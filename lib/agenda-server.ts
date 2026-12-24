// lib/agenda-server.ts
//
// Escritura y sincronización de la agenda de vehículos. Es el único lugar que crea o
// cambia bloqueos: cada escritura bloquea la fila del vehículo (SELECT … FOR UPDATE) y
// revisa los cruces dentro de la misma transacción, así dos personas guardando a la vez
// no pueden ocupar el mismo horario.
import { Prisma, type BloqueoVehiculo, type EnvioConductor, type VehiculoFlota } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getDatos, origenDestinoReserva } from '@/types/reserva-datos';
import { buildColombiaDateTime, parseHoraReserva } from '@/lib/google-calendar-service';
import { categoriaDeServicio } from '@/lib/servicio-categoria';
import {
    MARGEN_MINUTOS, desdeHoraColombia, duracionSugerida, estimarCapacidad, normalizarPlaca, numeroWhatsApp,
    type BloqueoAgenda, type ConductorAgenda, type EstadoBloqueo, type EstadoEnvio, type ReservaDelDia,
} from '@/lib/agenda';

type Tx = Prisma.TransactionClient;

export class AgendaError extends Error {
    constructor(public status: number, message: string, public detalle?: Record<string, unknown>) {
        super(message);
    }
}

const ESTADOS: EstadoBloqueo[] = ['POR_CONFIRMAR', 'CONFIRMADO', 'MANTENIMIENTO', 'CANCELADO'];

// ─── Reserva → datos del horario ─────────────────────────────

export const INCLUDE_RESERVA = { servicio: true } satisfies Prisma.ReservaInclude;
type ReservaAgenda = Prisma.ReservaGetPayload<{ include: typeof INCLUDE_RESERVA }>;

/** Lo que el horario copia de la reserva. Se guarda como snapshot para saber qué cambió. */
interface CamposReserva {
    inicio: string;
    cliente: string;
    celular: string;
    recogida: string;
    destino: string;
    pasajeros: number;
    valorServicio: number | null;
    comision: number | null;
}

export function camposDeReserva(r: ReservaAgenda): CamposReserva {
    const { origen, destino } = origenDestinoReserva(r as Parameters<typeof origenDestinoReserva>[0]);
    // Lo que vale el servicio, sin el recargo de tarjeta que se queda la pasarela.
    const valor = Number(r.precioTotal) - Number(r.comisionBold ?? 0);
    return {
        inicio: new Date(`${buildColombiaDateTime(r.fecha, r.hora)}-05:00`).toISOString(),
        cliente: r.nombreCliente,
        celular: r.whatsappCliente,
        recogida: origen,
        destino,
        pasajeros: r.numeroPasajeros,
        valorServicio: valor > 0 ? valor : null,
        comision: Number(r.comisionAliado) > 0 ? Number(r.comisionAliado) : null,
    };
}

function nombreServicio(nombre: unknown): string {
    if (typeof nombre === 'string') return nombre;
    return (nombre as { es?: string } | null)?.es ?? 'Servicio';
}

function reservaDelDia(
    r: ReservaAgenda,
    extra: Pick<ReservaDelDia, 'conductor' | 'asignada' | 'alerta'>,
): ReservaDelDia {
    const campos = camposDeReserva(r);
    const minutos = duracionSugerida({
        categoria: r.categoriaServicio ?? categoriaDeServicio(r.servicio),
        duracion: r.servicio.duracion,
        cantidadHoras: Number(getDatos(r.datos).cantidadHoras) || null,
    });
    return {
        id: r.id,
        codigo: r.codigo,
        servicio: nombreServicio(r.servicio.nombre),
        ...campos,
        fin: new Date(new Date(campos.inicio).getTime() + minutos * 60_000).toISOString(),
        horaPendiente: parseHoraReserva(r.hora) === null,
        notas: r.notas,
        estado: r.estado,
        ...extra,
    };
}

// ─── Lectura ─────────────────────────────────────────────────

export const INCLUDE_BLOQUEO = {
    vehiculo: true,
    envios: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.BloqueoVehiculoInclude;

type BloqueoCompleto = BloqueoVehiculo & { vehiculo: VehiculoFlota; envios: EnvioConductor[] };

function estadoEnvio(b: BloqueoCompleto): EstadoEnvio {
    const ultimo = b.envios[0];
    if (!ultimo) return 'sin_enviar';
    if (ultimo.version >= b.version) return 'enviado';
    return b.estado === 'CANCELADO' ? 'avisar_cancelacion' : 'reenviar';
}

export function aBloqueoAgenda(b: BloqueoCompleto): BloqueoAgenda {
    const ultimo = b.envios[0];
    return {
        id: b.id,
        vehiculoId: b.vehiculoId,
        placa: b.vehiculo.placa,
        estado: b.estado,
        inicio: b.inicio.toISOString(),
        fin: b.fin.toISOString(),
        origen: b.origen,
        cliente: b.cliente,
        celular: b.celular,
        recogida: b.recogida,
        destino: b.destino,
        pasajeros: b.pasajeros,
        valorServicio: b.valorServicio === null ? null : Number(b.valorServicio),
        comision: b.comision === null ? null : Number(b.comision),
        conductorReemplazo: b.conductorReemplazo,
        celularReemplazo: b.celularReemplazo,
        notas: b.notas,
        version: b.version,
        reservaId: b.reservaId,
        reservaCodigo: b.reservaCodigo,
        motivoLiberacion: b.motivoLiberacion,
        envio: estadoEnvio(b),
        ultimoEnvio: ultimo ? { usuario: ultimo.usuario, fecha: ultimo.createdAt.toISOString() } : null,
    };
}

function filtroCruce(inicio: Date, fin: Date, excluirId?: string): Prisma.BloqueoVehiculoWhereInput {
    const margen = MARGEN_MINUTOS * 60_000;
    return {
        estado: { not: 'CANCELADO' },
        inicio: { lt: new Date(fin.getTime() + margen) },
        fin: { gt: new Date(inicio.getTime() - margen) },
        ...(excluirId ? { id: { not: excluirId } } : {}),
    };
}

/** Vehículos activos, con cupo suficiente y libres en ese horario. */
export async function vehiculosDisponibles(inicio: Date, fin: Date, pax: number, excluirId?: string) {
    return prisma.vehiculoFlota.findMany({
        where: { activo: true, capacidad: { gte: pax }, bloqueos: { none: filtroCruce(inicio, fin, excluirId) } },
        orderBy: [{ capacidad: 'asc' }, { placa: 'asc' }],
    });
}

// ─── Validación al guardar ───────────────────────────────────

async function validarCupo(
    tx: Tx,
    b: { vehiculoId: string; inicio: Date; fin: Date; pasajeros: number; estado: string },
    excluirId?: string,
) {
    // Quien llegue segundo espera aquí y, al seguir, ya ve lo que guardó el primero.
    await tx.$queryRaw`SELECT "id" FROM "VehiculoFlota" WHERE "id" = ${b.vehiculoId} FOR UPDATE`;
    const vehiculo = await tx.vehiculoFlota.findUnique({ where: { id: b.vehiculoId } });
    if (!vehiculo) throw new AgendaError(404, 'Ese vehículo no existe');
    if (!vehiculo.activo) throw new AgendaError(422, `El vehículo ${vehiculo.placa} está inactivo`);
    if (b.estado !== 'MANTENIMIENTO' && b.pasajeros > vehiculo.capacidad) {
        throw new AgendaError(422, `${vehiculo.placa} lleva máximo ${vehiculo.capacidad} pasajeros`);
    }
    const cruce = await tx.bloqueoVehiculo.findFirst({
        where: { vehiculoId: b.vehiculoId, ...filtroCruce(b.inicio, b.fin, excluirId) },
        orderBy: { inicio: 'asc' },
    });
    if (cruce) {
        throw new AgendaError(409, `${vehiculo.placa} ya está ocupado en ese horario`, {
            cruce: {
                id: cruce.id, inicio: cruce.inicio.toISOString(), fin: cruce.fin.toISOString(),
                estado: cruce.estado, cliente: cruce.cliente,
            },
        });
    }
}

const texto = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

function dinero(v: unknown, campo: string): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 9_999_999_999) throw new AgendaError(400, `${campo} no es un valor válido`);
    return n;
}

/** Lee del body solo los campos conocidos que vengan, ya validados. */
function leerCampos(body: Record<string, unknown>) {
    const c: Prisma.BloqueoVehiculoUncheckedUpdateInput & {
        vehiculoId?: string; inicio?: Date; fin?: Date; estado?: EstadoBloqueo; pasajeros?: number;
    } = {};
    if (body.vehiculoId !== undefined) c.vehiculoId = texto(body.vehiculoId);
    for (const k of ['inicio', 'fin'] as const) {
        if (body[k] === undefined) continue;
        const d = desdeHoraColombia(body[k]);
        if (!d) throw new AgendaError(400, `La hora de ${k === 'inicio' ? 'inicio' : 'fin'} no es válida`);
        c[k] = d;
    }
    if (body.estado !== undefined) {
        if (!ESTADOS.includes(body.estado as EstadoBloqueo)) throw new AgendaError(400, 'Estado no válido');
        c.estado = body.estado as EstadoBloqueo;
    }
    if (body.pasajeros !== undefined) {
        const n = Number(body.pasajeros);
        if (!Number.isInteger(n) || n < 0) throw new AgendaError(400, 'El número de pasajeros no es válido');
        c.pasajeros = n;
    }
    for (const k of ['cliente', 'celular', 'recogida', 'destino', 'conductorReemplazo', 'celularReemplazo'] as const) {
        if (body[k] !== undefined) c[k] = texto(body[k]);
    }
    if (body.notas !== undefined) c.notas = texto(body.notas, 2000) || null;
    if (body.valorServicio !== undefined) c.valorServicio = dinero(body.valorServicio, 'El valor del servicio');
    if (body.comision !== undefined) c.comision = dinero(body.comision, 'La comisión');
    return c;
}

function validarHorario(inicio: Date, fin: Date) {
    if (fin <= inicio) throw new AgendaError(400, 'La hora final debe ser posterior a la inicial');
}

/** ¿Cambia algo que va en el mensaje del conductor? Confirmar un servicio no obliga a reenviar. */
function cambiaMensaje(antes: BloqueoVehiculo, c: Record<string, unknown>): boolean {
    return Object.entries(c).some(([k, v]) => {
        if (k === 'estado') return (v === 'CANCELADO') !== (antes.estado === 'CANCELADO');
        const previo = antes[k as keyof BloqueoVehiculo];
        if (v instanceof Date) return v.getTime() !== (previo as Date).getTime();
        if (k === 'valorServicio' || k === 'comision') return (previo === null ? null : Number(previo)) !== v;
        return (previo ?? '') !== (v ?? '');
    });
}

// ─── Escritura ───────────────────────────────────────────────

export async function crearBloqueo(body: Record<string, unknown>, usuario: string): Promise<BloqueoAgenda> {
    const c = leerCampos(body);
    if (!c.vehiculoId) throw new AgendaError(400, 'Escoge un vehículo');
    if (!c.inicio || !c.fin) throw new AgendaError(400, 'Faltan la hora de inicio y la hora final');
    if (c.estado === 'CANCELADO') throw new AgendaError(400, 'Un horario nuevo no puede empezar cancelado');
    validarHorario(c.inicio, c.fin);
    const reservaId = texto(body.reservaId);
    if (reservaId && c.estado === 'MANTENIMIENTO') throw new AgendaError(400, 'Una reserva no puede quedar como mantenimiento');

    const creado = await prisma.$transaction(async (tx) => {
        let deReserva: Partial<Prisma.BloqueoVehiculoUncheckedCreateInput> = {};
        if (reservaId) {
            await tx.$queryRaw`SELECT "id" FROM "Reserva" WHERE "id" = ${reservaId} FOR UPDATE`;
            const r = await tx.reserva.findUnique({ where: { id: reservaId }, include: INCLUDE_RESERVA });
            if (!r) throw new AgendaError(404, 'Esa reserva ya no existe');
            if (r.estado === 'CANCELLED') throw new AgendaError(409, 'Esa reserva está cancelada');
            const otra = await tx.bloqueoVehiculo.findFirst({
                where: { reservaId, estado: { not: 'CANCELADO' } }, include: { vehiculo: true },
            });
            if (otra) throw new AgendaError(409, `La reserva ${r.codigo} ya está asignada a ${otra.vehiculo.placa}`);
            const campos = camposDeReserva(r);
            const { inicio: _inicio, ...sinHora } = campos;
            deReserva = {
                ...sinHora,
                notas: r.notas,
                origen: 'reserva',
                reservaId,
                reservaCodigo: r.codigo,
                reservaSnapshot: campos as unknown as Prisma.InputJsonValue,
            };
        }
        const data = {
            ...deReserva, ...c, creadoPor: usuario,
            vehiculoId: c.vehiculoId!, inicio: c.inicio!, fin: c.fin!,
            estado: c.estado ?? 'POR_CONFIRMAR',
        } as Prisma.BloqueoVehiculoUncheckedCreateInput;
        await validarCupo(tx, {
            vehiculoId: c.vehiculoId!, inicio: c.inicio!, fin: c.fin!,
            pasajeros: data.pasajeros ?? 0, estado: data.estado!,
        });
        return tx.bloqueoVehiculo.create({ data, include: INCLUDE_BLOQUEO });
    });
    return aBloqueoAgenda(creado);
}

export async function actualizarBloqueo(id: string, body: Record<string, unknown>): Promise<BloqueoAgenda> {
    const c = leerCampos(body);
    const guardado = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "BloqueoVehiculo" WHERE "id" = ${id} FOR UPDATE`;
        const antes = await tx.bloqueoVehiculo.findUnique({ where: { id } });
        if (!antes) throw new AgendaError(404, 'Ese horario ya no existe');
        const final = {
            vehiculoId: c.vehiculoId ?? antes.vehiculoId,
            inicio: c.inicio ?? antes.inicio,
            fin: c.fin ?? antes.fin,
            pasajeros: c.pasajeros ?? antes.pasajeros,
            estado: c.estado ?? antes.estado,
        };
        validarHorario(final.inicio, final.fin);
        if (antes.reservaCodigo && final.estado === 'MANTENIMIENTO') {
            throw new AgendaError(400, 'Una reserva no puede quedar como mantenimiento');
        }
        if (antes.estado === 'CANCELADO' && final.estado !== 'CANCELADO' && antes.reservaCodigo) {
            // La reserva pudo cancelarse o reasignarse mientras tanto: se asigna de nuevo desde la lista.
            throw new AgendaError(409, 'Asigna de nuevo la reserva desde «Reservas»');
        }
        if (final.estado !== 'CANCELADO') await validarCupo(tx, final, id);
        return tx.bloqueoVehiculo.update({
            where: { id },
            data: { ...c, ...(cambiaMensaje(antes, c) ? { version: { increment: 1 } } : {}) },
            include: INCLUDE_BLOQUEO,
        });
    });
    return aBloqueoAgenda(guardado);
}

/** Deja constancia de que se abrió WhatsApp. No significa que el mensaje se envió ni se leyó. */
export async function registrarEnvio(id: string, version: unknown, medio: unknown, usuario: string): Promise<BloqueoAgenda> {
    const b = await prisma.bloqueoVehiculo.findUnique({ where: { id } });
    if (!b) throw new AgendaError(404, 'Ese horario ya no existe');
    if (b.estado === 'MANTENIMIENTO') throw new AgendaError(400, 'Un mantenimiento no se envía al conductor');
    const v = Number(version);
    if (!Number.isInteger(v) || v < 1 || v > b.version) throw new AgendaError(400, 'Versión no válida');
    // Se guarda la versión que la persona vio: si alguien la cambió entretanto, sigue pidiendo reenvío.
    await prisma.envioConductor.create({
        data: { bloqueoId: id, usuario, version: v, medio: medio === 'grupo' ? 'grupo' : 'conductor' },
    });
    return aBloqueoAgenda(await prisma.bloqueoVehiculo.findUniqueOrThrow({ where: { id }, include: INCLUDE_BLOQUEO }));
}

// ─── Sincronización con las reservas ─────────────────────────

/**
 * Pone al día los horarios creados desde reservas. Las reservas se modifican en decenas de
 * rutas (panel, pagos, cliente, bot), así que en vez de avisar desde cada una, la agenda
 * compara al abrirse. Solo copia los campos que cambiaron en la reserva: lo que la persona
 * ajustó a mano en la agenda (p. ej. recoger 15 minutos antes) se respeta.
 */
export async function sincronizarReservas(ahora = new Date()): Promise<void> {
    const candidatos = await prisma.bloqueoVehiculo.findMany({
        where: { estado: { not: 'CANCELADO' }, reservaCodigo: { not: null }, fin: { gte: ahora } },
        include: { reserva: { include: INCLUDE_RESERVA } },
    });
    for (const b of candidatos) {
        if (cambiosDeReserva(b, b.reserva)) await sincronizarUno(b.id);
    }
}

type Cambio = { cancelar: string } | { campos: Record<string, unknown>; snapshot: CamposReserva };

export function cambiosDeReserva(b: BloqueoVehiculo, r: ReservaAgenda | null): Cambio | null {
    if (!r) return { cancelar: 'La reserva se eliminó' };
    if (r.estado === 'CANCELLED') return { cancelar: 'La reserva se canceló' };
    const actual = camposDeReserva(r);
    const previo = (b.reservaSnapshot ?? {}) as Partial<CamposReserva>;
    const campos: Record<string, unknown> = {};
    for (const k of Object.keys(actual) as (keyof CamposReserva)[]) {
        if (actual[k] === previo[k]) continue;
        if (k === 'inicio') {
            // Se mueve el horario completo lo mismo que se movió la reserva.
            const delta = new Date(actual.inicio).getTime() - new Date(previo.inicio ?? b.inicio).getTime();
            campos.inicio = new Date(b.inicio.getTime() + delta);
            campos.fin = new Date(b.fin.getTime() + delta);
        } else {
            campos[k] = actual[k];
        }
    }
    return Object.keys(campos).length ? { campos, snapshot: actual } : null;
}

async function sincronizarUno(id: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "BloqueoVehiculo" WHERE "id" = ${id} FOR UPDATE`;
        const b = await tx.bloqueoVehiculo.findUnique({ where: { id }, include: { reserva: { include: INCLUDE_RESERVA } } });
        if (!b || b.estado === 'CANCELADO') return;
        const cambio = cambiosDeReserva(b, b.reserva);
        if (!cambio) return;
        const liberar = (motivo: string) => tx.bloqueoVehiculo.update({
            where: { id },
            data: { estado: 'CANCELADO', motivoLiberacion: motivo, version: { increment: 1 } },
        });
        if ('cancelar' in cambio) {
            await liberar(cambio.cancelar);
            return;
        }
        const { campos, snapshot } = cambio;
        try {
            if (campos.inicio || campos.pasajeros !== undefined) {
                await validarCupo(tx, { ...b, ...campos } as typeof b, id);
            }
        } catch (e) {
            if (!(e instanceof AgendaError)) throw e;
            await liberar(`La reserva cambió y ya no cabe en el vehículo asignado: ${e.message}`);
            return;
        }
        await tx.bloqueoVehiculo.update({
            where: { id },
            data: {
                ...campos,
                reservaSnapshot: snapshot as unknown as Prisma.InputJsonValue,
                ...(cambiaMensaje(b, campos) ? { version: { increment: 1 } } : {}),
            },
        });
    });
}

/** Todas las reservas de la plataforma en el rango, en cualquier estado menos canceladas. */
export async function reservasDelRango(desde: Date, hasta: Date): Promise<ReservaDelDia[]> {
    const reservas = await prisma.reserva.findMany({
        where: {
            // `fecha` se guarda al mediodía UTC del día del servicio.
            fecha: { gte: desde, lt: hasta },
            estado: { not: 'CANCELLED' },
        },
        include: {
            ...INCLUDE_RESERVA,
            conductor: { select: { id: true, nombre: true, placa: true } },
            bloqueosVehiculo: { orderBy: { updatedAt: 'desc' }, include: { vehiculo: { select: { placa: true } } } },
        },
        orderBy: [{ fecha: 'asc' }, { hora: 'asc' }],
        take: 1000,
    });
    return reservas
        .map((r) => {
            const vigente = r.bloqueosVehiculo.find((b) => b.estado !== 'CANCELADO');
            return reservaDelDia(r, {
                conductor: r.conductor ? { id: r.conductor.id, texto: `${r.conductor.nombre.trim()} · ${normalizarPlaca(r.conductor.placa)}` } : null,
                asignada: vigente ? { bloqueoId: vigente.id, placa: vigente.vehiculo.placa } : null,
                alerta: vigente ? null : r.bloqueosVehiculo.find((b) => b.motivoLiberacion)?.motivoLiberacion ?? null,
            });
        })
        .sort((a, b) => a.inicio.localeCompare(b.inicio));
}

// ─── Conductores de la plataforma ────────────────────────────

/**
 * Conductores activos para escoger al asignar. Si el carro de alguno no está en la agenda, se
 * agrega con la capacidad estimada; los que ya están no se tocan, aunque estén inactivos.
 */
export async function conductoresDeAgenda(): Promise<ConductorAgenda[]> {
    const [filas, flota] = await Promise.all([
        prisma.conductor.findMany({
            where: { activo: true },
            select: { id: true, nombre: true, telefono: true, whatsapp: true, placa: true },
            orderBy: { createdAt: 'desc' },
        }),
        prisma.vehiculoFlota.findMany({ select: { placa: true } }),
    ]);
    const conductores = filas.map((c) => ({
        id: c.id,
        nombre: c.nombre.trim().replace(/\s+/g, ' '),
        // Hay números guardados sin el 57 pero con "+": se prefiere el que sí parece un celular.
        celular: [c.telefono, c.whatsapp].find((t) => /^(57)?3\d{9}$/.test(t.replace(/\D/g, '')))
            ?? [c.telefono, c.whatsapp].find((t) => numeroWhatsApp(t)) ?? '',
        placa: normalizarPlaca(c.placa),
    }));

    const conocidas = new Set(flota.map((v) => v.placa));
    const nuevos = conductores.filter((c) => {
        if (!/^[A-Z0-9]{5,7}$/.test(c.placa) || conocidas.has(c.placa)) return false;
        conocidas.add(c.placa);
        return true;
    });
    if (nuevos.length) {
        const placas = new Map(filas.map((c) => [c.id, normalizarPlaca(c.placa)]));
        const reservas = await prisma.reserva.findMany({
            where: { estado: { not: 'CANCELLED' }, conductorId: { in: filas.map((c) => c.id) } },
            select: { conductorId: true, numeroPasajeros: true },
        });
        await prisma.vehiculoFlota.createMany({
            data: nuevos.map((c) => {
                const capacidad = estimarCapacidad(
                    reservas.filter((r) => placas.get(r.conductorId ?? '') === c.placa).map((r) => r.numeroPasajeros),
                );
                return {
                    placa: c.placa,
                    tipo: capacidad <= 4 ? 'Automóvil' : capacidad <= 18 ? 'Van' : 'Bus',
                    capacidad,
                    conductorHabitual: c.nombre,
                    celularConductor: c.celular,
                    vinculacion: 'AFILIADO' as const,
                    notas: 'Cargado desde Conductores. Tipo, capacidad y vinculación estimados: confirmar.',
                };
            }),
            skipDuplicates: true,
        });
    }
    return conductores.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}
