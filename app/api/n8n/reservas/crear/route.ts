// app/api/n8n/reservas/crear/route.ts
//
// Crea una COTIZACIÓN-RESERVA desde el agente de WhatsApp (n8n).
// La reserva queda en PENDING_PAYMENT y se devuelve el enlace a
// /reservas/confirmar/{codigo}, donde el viajero ve el formulario ya lleno y paga con Bold.
//
// El precio se calcula EXACTAMENTE igual que el formulario web directo (cliente final,
// sin aliado): tours por persona con `totalPorPersona`; el resto con
// `recalcularPrecioWebDirecto` (Olaya Herrera, por horas, compartido, adicionales,
// recargo nocturno y recargo de municipio vía MunicipioConfig).
//
// Huésped referido por un aliado ("vengo de parte de Amoblados Velásquez"): el agente envía
// `aliado` (nombre o código). La reserva queda a nombre del aliado y se cobra IGUAL que en su
// página co-branded: precio del aliado por vehículo + su comisión (o ±10 % en tours por persona).
//
// Tours: se agendan hasta las 8:00 p. m. (hora Colombia) del día anterior (lib/tour-anticipacion).
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkApiKey, unauthorized } from '../../_auth';
import { recalcularPrecioWebDirecto } from '@/lib/priceCalculator';
import { categoriaDeServicio, modeloPrecioDeServicio } from '@/lib/servicio-categoria';
import { calculateBoldCommission } from '@/lib/bold';
import { getConfiguracion, totalPorPersona, comisionPorPersona } from '@/types/servicio-config';
import { buildDatosFromBody } from '@/types/reserva-datos';
import { TipoServicio, Municipio, EstadoReserva, EstadoPago } from '@prisma/client';
import { calcularAnticipo } from '@/lib/anticipo';
import { buscarAliado } from '@/lib/aliado-match';
import { buscarTarifaSoloIda, esMedellin, reglaAeropuerto, vehiculoEnComun } from '@/lib/tarifa-aeropuerto-municipio';
import { esServicioTour, plazoTour, HORA_LIMITE_TOUR } from '@/lib/tour-anticipacion';
import crypto from 'crypto';

/** Silla para niños: valor fijo por silla y por día (documento comercial, 10/11/2026). */
const VALOR_SILLA_NINO = 70_000;
/** Descuento autorizado: 10 % sobre los dos trayectos de aeropuerto, solo si el viajero lo pide. */
const DESCUENTO_IDA_REGRESO = 0.10;
type FormaPago = 'BOLD' | 'EFECTIVO' | 'TRANSFERENCIA';

export const dynamic = 'force-dynamic';

const MUNICIPIOS_BASE: Municipio[] = ['MEDELLIN', 'POBLADO', 'LAURELES', 'SABANETA', 'BELLO', 'ITAGUI', 'ENVIGADO'];
const AEROPUERTOS = ['JOSE_MARIA_CORDOVA', 'OLAYA_HERRERA'] as const;

async function generateUniqueCodigo(): Promise<string> {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let codigo: string;
    let exists = true;
    do {
        codigo = '';
        for (let i = 0; i < 8; i++) {
            codigo += chars.charAt(crypto.randomInt(0, chars.length));
        }
        const existing = await prisma.reserva.findUnique({ where: { codigo } });
        exists = !!existing;
    } while (exists);
    return codigo!;
}

function fail(error: string, status = 400, extra: Record<string, unknown> = {}) {
    return NextResponse.json({ success: false, error, ...extra }, { status });
}

/** Normaliza texto para comparar nombres de municipio ("Rionegro" == "rionegro " == "Ríonegro"). */
function norm(s: string): string {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

/** Fecha de hoy en Colombia (UTC-5, sin horario de verano), formato YYYY-MM-DD. */
function hoyBogota(): string {
    return new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
}

export async function POST(request: NextRequest) {
    if (!checkApiKey(request)) return unauthorized();

    try {
        const body = await request.json();
        const {
            nombreCliente,
            whatsappCliente,
            servicioTipo,
            servicioId,
            fecha,
            idioma = 'ES',
            aeropuertoNombre,
            aeropuertoTipo,
            municipio,
            municipioNombre,
            notas,
        } = body;
        const emailCliente = typeof body.emailCliente === 'string' ? body.emailCliente.trim().toLowerCase() : body.emailCliente;
        const numeroPasajeros = Number(body.numeroPasajeros);
        const datosDinamicos: Record<string, unknown> =
            body.datosDinamicos && typeof body.datosDinamicos === 'object' ? body.datosDinamicos : {};
        const cantidadHorasRaw = body.cantidadHoras ?? datosDinamicos.cantidadHoras;
        const cantidadHoras = cantidadHorasRaw != null && cantidadHorasRaw !== '' ? Number(cantidadHorasRaw) : undefined;
        // soloConsultar: calcula el valor sin crear la reserva (el agente lo usa antes del resumen).
        const soloConsultar = body.soloConsultar === true || body.soloConsultar === 'true';
        // Transferencia con anticipo del 30 % (sin recargo); el saldo se paga el día del servicio.
        const anticipoTransferencia = body.anticipo === true || body.anticipo === 'true';
        const formaPago: FormaPago = (['EFECTIVO', 'TRANSFERENCIA'] as const).includes(String(body.formaPago || '').toUpperCase() as any)
            ? (String(body.formaPago).toUpperCase() as FormaPago) : 'BOLD';
        const sillasNinos = Math.max(0, Math.min(10, Math.floor(Number(body.sillasNinos) || 0)));
        const descuentoIdaRegreso = body.descuentoIdaRegreso === true || body.descuentoIdaRegreso === 'true';
        const documento = typeof body.documento === 'string' ? body.documento.trim().slice(0, 40) : '';
        const factura = typeof body.factura === 'string' ? body.factura.trim().slice(0, 300) : '';
        // Aliado que refirió al huésped: nombre ("Housy Host") o código ("697025").
        const aliadoTexto = [body.aliado, body.codigoAliado, body.aliadoNombre]
            .find((v) => typeof v === 'string' && v.trim()) as string | undefined;

        const requeridos = soloConsultar
            ? ['fecha', 'numeroPasajeros']
            : ['nombreCliente', 'whatsappCliente', 'emailCliente', 'fecha', 'numeroPasajeros'];
        const missing = requeridos.filter((k) => !body[k]);
        if (!servicioTipo && !servicioId) missing.push('servicioTipo o servicioId');
        if (missing.length > 0) {
            return fail(`Campos requeridos: ${missing.join(', ')}`);
        }

        if (!Number.isInteger(numeroPasajeros) || numeroPasajeros < 1) {
            return fail('numeroPasajeros debe ser un número entero mayor a 0');
        }

        if (!soloConsultar && (typeof emailCliente !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailCliente))) {
            return fail('emailCliente inválido');
        }

        // La fecha debe llegar como YYYY-MM-DD. Se almacena al mediodía UTC
        // (T12:00:00.000Z) para que el día calendario sea idéntico en UTC y en
        // America/Bogota (UTC-5) y no se desplace en el calendario ni en los correos.
        const fechaSolo = typeof fecha === 'string' ? fecha.slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaSolo)) {
            return fail('Fecha inválida. Use formato YYYY-MM-DD');
        }
        const fechaDate = new Date(fechaSolo + 'T12:00:00.000Z');
        if (isNaN(fechaDate.getTime())) {
            return fail('Fecha inválida. Use formato YYYY-MM-DD');
        }
        if (fechaSolo < hoyBogota()) {
            return fail('La fecha ya pasó', 400, { status: 'fecha_pasada' });
        }

        const servicio = await prisma.servicio.findFirst({
            where: servicioId
                ? { id: servicioId, activo: true }
                : { tipoServicio: servicioTipo as TipoServicio, activo: true },
            include: {
                vehiculosPermitidos: {
                    include: { vehiculo: true },
                },
            },
        });

        if (!servicio) {
            return fail('Servicio no disponible', 400, { status: 'servicio_no_encontrado' });
        }

        if ((servicio as any).esMunicipal) {
            return fail(
                'Los traslados municipales se cotizan desde el formulario web',
                400,
                { status: 'municipal', linkReserva: `${appUrl()}/reservas/transporte-municipal` }
            );
        }

        // Tours: hasta las 8:00 p. m. (hora Colombia) del día anterior.
        if (esServicioTour(servicio as any)) {
            const plazo = plazoTour(fechaSolo);
            if (!plazo.permitido) {
                return fail(
                    `Los tours se agendan hasta las ${HORA_LIMITE_TOUR - 12}:00 p. m. del día anterior. La fecha más próxima disponible es ${plazo.primeraFechaDisponible}.`,
                    400,
                    { status: 'tour_fuera_de_plazo', primeraFechaDisponible: plazo.primeraFechaDisponible }
                );
            }
        }

        // Aliado que refirió al huésped.
        let aliado: { id: string; nombre: string; codigo: string; tipo: string; email: string; soloPagoTarjeta: boolean; soloPagoEfectivo: boolean } | null = null;
        if (aliadoTexto) {
            const aliados = await prisma.aliado.findMany({
                where: { activo: true },
                select: { id: true, nombre: true, codigo: true, tipo: true, email: true, soloPagoTarjeta: true, soloPagoEfectivo: true },
            });
            const r = buscarAliado(aliadoTexto, aliados);
            if (r.estado !== 'encontrado') {
                const candidatos = r.candidatos.map((a) => a.nombre.trim());
                return fail(
                    r.estado === 'ambiguo'
                        ? `"${aliadoTexto}" coincide con varios aliados: ${candidatos.join(', ')}. Pregunta al huésped cuál es.`
                        : `No hay un aliado activo llamado "${aliadoTexto}".`,
                    400,
                    { status: r.estado === 'ambiguo' ? 'aliado_ambiguo' : 'aliado_no_encontrado', candidatos }
                );
            }
            aliado = r.aliado;
            if (aliado.soloPagoTarjeta && formaPago !== 'BOLD') {
                return fail(`${aliado.nombre.trim()} solo acepta pago con tarjeta (Bold)`, 400, { status: 'aliado_solo_tarjeta' });
            }
            if (aliado.soloPagoEfectivo && formaPago === 'BOLD') {
                return fail(`${aliado.nombre.trim()} solo acepta pago en efectivo`, 400, { status: 'aliado_solo_efectivo' });
            }
        }

        // Precios propios del aliado para este servicio (los mismos de su página co-branded).
        const servicioAliado = aliado
            ? await prisma.servicioAliado.findUnique({
                where: { aliadoId_servicioId: { aliadoId: aliado.id, servicioId: servicio.id } },
                include: { preciosVehiculos: { where: { activo: true }, include: { vehiculo: true } } },
            })
            : null;
        const preciosAliado = servicioAliado?.activo !== false ? (servicioAliado?.preciosVehiculos ?? []) : [];
        // Vista del servicio con los precios del aliado: vehículos y recargo nocturno propios.
        const servicioPrecio: any = preciosAliado.length > 0
            ? {
                ...servicio,
                vehiculosPermitidos: preciosAliado.map((pv) => ({
                    vehiculoId: pv.vehiculoId,
                    precio: Number(pv.precioBase),
                    precioOlaya: pv.precioBaseOlaya != null ? Number(pv.precioBaseOlaya) : null,
                    vehiculo: pv.vehiculo,
                })),
                ...(servicioAliado?.sobrescribirRecargoNocturno
                    ? {
                        aplicaRecargoNocturno: servicioAliado.aplicaRecargoNocturno ?? false,
                        montoRecargoNocturno: servicioAliado.montoRecargoNocturno,
                        recargoNocturnoInicio: servicioAliado.recargoNocturnoInicio,
                        recargoNocturnoFin: servicioAliado.recargoNocturnoFin,
                    }
                    : {}),
            }
            : servicio;

        const cfg = getConfiguracion((servicio as any).configuracion);
        const esPorPersona = cfg.tipoTarifa === 'POR_PERSONA';

        // Hora: obligatoria salvo en tours por persona (el formulario web usa 08:00 por defecto).
        const hora: string = typeof body.hora === 'string' && body.hora ? body.hora : (esPorPersona ? '08:00' : '');
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
            return fail('Hora inválida. Use formato HH:MM (24 horas)');
        }

        // Aeropuerto
        const aeropuerto = AEROPUERTOS.includes(aeropuertoNombre) ? (aeropuertoNombre as (typeof AEROPUERTOS)[number]) : null;
        if (servicio.esAeropuerto) {
            if (!aeropuerto) {
                return fail('aeropuertoNombre requerido: JOSE_MARIA_CORDOVA u OLAYA_HERRERA', 400, { status: 'falta_aeropuerto' });
            }
            if (aeropuertoTipo !== 'DESDE' && aeropuertoTipo !== 'HACIA') {
                return fail('aeropuertoTipo requerido: DESDE (llegada, recoger en el aeropuerto) o HACIA (salida, llevar al aeropuerto)', 400, { status: 'falta_aeropuerto_tipo' });
            }
        }

        // Por horas: mínimo 4 horas, igual que la web.
        if (servicio.esPorHoras) {
            if (!cantidadHoras || !Number.isInteger(cantidadHoras) || cantidadHoras < 4) {
                return fail('cantidadHoras requerido (entero, mínimo 4)', 400, { status: 'falta_horas' });
            }
        }

        // Municipio / zona de recogida → recargo vía MunicipioConfig (igual que el wizard).
        let municipioFinal: Municipio | null = null;
        let municipioConfigId: string | null = null;
        let municipioConfigRecargo = 0;
        let otroMunicipio: string | null = null;
        // Aeropuerto con un municipio sin recargo propio: tarifa solo ida Medellín → municipio.
        let soloIda: { vehiculosPermitidos: any[] } | null = null;
        const nombreMunicipio = typeof municipioNombre === 'string' ? municipioNombre.trim() : '';
        // El agente nuevo siempre confirma el municipio en los traslados de aeropuerto: si no llega,
        // se le pide en vez de asumir Medellín.
        if (servicio.esAeropuerto && body.exigirMunicipio === true && !nombreMunicipio && !municipio) {
            return fail(
                'Falta el municipio del viajero: a dónde va (llegada) o de dónde sale (salida). No supongas que es Medellín.',
                400,
                { status: 'falta_municipio' }
            );
        }
        if (!esPorPersona && !servicio.esCompartido) {
            if (municipio && MUNICIPIOS_BASE.includes(municipio as Municipio)) {
                municipioFinal = municipio as Municipio;
            } else if (nombreMunicipio && !(servicio.esAeropuerto && esMedellin(nombreMunicipio))) {
                const configs = await prisma.municipioConfig.findMany({
                    where: { activo: true },
                    select: { id: true, nombreES: true, nombreEN: true, recargo: true },
                });
                const buscado = norm(municipioNombre);
                const mc = configs.find((c) => norm(c.nombreES) === buscado || norm(c.nombreEN) === buscado);
                const regla = servicio.esAeropuerto ? reglaAeropuerto(nombreMunicipio, mc ? Number(mc.recargo) || 0 : null) : null;
                if (regla === 'traslado_guatape' || regla === 'solo_ida_mas_aeropuerto') {
                    const candidatos = await prisma.servicio.findMany({
                        where: { activo: true, OR: [{ esMunicipal: true }, { esTraslado: true }] },
                        include: { vehiculosPermitidos: { include: { vehiculo: true } } },
                    });
                    const tarifa = buscarTarifaSoloIda(nombreMunicipio, candidatos as any[]);
                    if (regla === 'traslado_guatape') {
                        return fail(
                            'Aeropuerto – Guatapé se cotiza con el Traslado Guatapé (solo ida), sin recargo de aeropuerto, si el viajero solo necesita que lo llevemos y lo dejemos allá.',
                            400,
                            { status: 'usar_traslado_guatape', servicioIdSugerido: tarifa?.id ?? null }
                        );
                    }
                    if (tarifa && aeropuerto === 'OLAYA_HERRERA') {
                        return fail(
                            `La tarifa entre el aeropuerto Olaya Herrera y ${nombreMunicipio} la confirma el equipo.`,
                            400,
                            { status: 'municipio_por_confirmar' }
                        );
                    }
                    if (tarifa) {
                        soloIda = tarifa;
                        otroMunicipio = mc?.nombreES ?? nombreMunicipio;
                    }
                }
                if (!mc && !soloIda) {
                    return fail(
                        `El municipio "${municipioNombre}" no tiene tarifa configurada`,
                        400,
                        { status: 'municipio_no_configurado' }
                    );
                }
                municipioFinal = 'OTRO';
                municipioConfigId = mc?.id ?? null;
                municipioConfigRecargo = soloIda ? 0 : Number(mc?.recargo) || 0;
                otroMunicipio = otroMunicipio ?? mc?.nombreES ?? null;
            } else {
                municipioFinal = 'MEDELLIN';
            }
        }

        // Vehículo: el más pequeño cuya capacidad cubre a los pasajeros (igual que el wizard).
        let vehiculoId: string | null = null;
        let vehiculoNombre: string | null = null;
        let tarifaSoloIda = 0;
        if (soloIda) {
            // El mismo vehículo debe tener precio en las dos tarifas (algunos municipios solo tienen auto y van).
            const comun = vehiculoEnComun(servicioPrecio.vehiculosPermitidos, soloIda.vehiculosPermitidos, numeroPasajeros);
            if (!comun) {
                return fail(`No hay vehículo disponible para ${numeroPasajeros} pasajeros a ${otroMunicipio}`, 400, { status: 'sin_vehiculo' });
            }
            vehiculoId = comun.vehiculoId;
            vehiculoNombre = comun.nombre;
            tarifaSoloIda = comun.tarifaSoloIda;
        } else if (!esPorPersona) {
            const opciones: Array<{ vehiculoId: string; vehiculo: { nombre: string; capacidadMaxima: number; capacidadMinima?: number | null } }> =
                [...servicioPrecio.vehiculosPermitidos].sort((a: any, b: any) => a.vehiculo.capacidadMaxima - b.vehiculo.capacidadMaxima);
            const vehiculoEntry = opciones.find((v) =>
                v.vehiculo.capacidadMaxima >= numeroPasajeros &&
                (v.vehiculo.capacidadMinima == null || v.vehiculo.capacidadMinima <= numeroPasajeros)
            ) ?? opciones.find((v) => v.vehiculo.capacidadMaxima >= numeroPasajeros);
            if (!vehiculoEntry) {
                return fail(`No hay vehículo disponible para ${numeroPasajeros} pasajeros`, 400, { status: 'sin_vehiculo' });
            }
            vehiculoId = vehiculoEntry.vehiculoId;
            vehiculoNombre = vehiculoEntry.vehiculo.nombre;
        }

        // Precio — misma lógica que POST /api/reservas (web directo, sin aliado).
        let precioBase = 0;
        let precioAdicionales = 0;
        let recargoNocturno = 0;
        let tarifaMunicipio = 0;
        if (esPorPersona) {
            precioBase = totalPorPersona(cfg.preciosPorPersona, numeroPasajeros);
        } else {
            const comp = recalcularPrecioWebDirecto({
                servicio: servicioPrecio,
                vehiculoId,
                numeroPasajeros,
                cantidadHoras: cantidadHoras ?? null,
                hora,
                datosDinamicos: datosDinamicos as any,
                aeropuertoNombre: aeropuerto,
                // Con tarifa solo ida, el municipio se suma aparte (puede no existir en MunicipioConfig).
                municipio: soloIda ? 'MEDELLIN' : municipioFinal,
                municipioConfigId: soloIda ? null : municipioConfigId,
                municipioConfigRecargo,
            });
            precioBase = comp.precioBase;
            precioAdicionales = comp.precioAdicionales;
            recargoNocturno = comp.recargoNocturno;
            tarifaMunicipio = soloIda ? tarifaSoloIda : comp.tarifaMunicipio;
        }

        precioAdicionales += sillasNinos * VALOR_SILLA_NINO;
        const bruto = precioBase + precioAdicionales + recargoNocturno + tarifaMunicipio;
        if (!Number.isFinite(bruto) || bruto <= 0) {
            return fail('El servicio no tiene precio configurado para estos datos', 400, { status: 'sin_precio' });
        }
        if (descuentoIdaRegreso && !servicio.esAeropuerto) {
            return fail('El descuento de ida y regreso solo aplica a traslados de aeropuerto', 400, { status: 'descuento_no_aplica' });
        }
        const descuento = descuentoIdaRegreso ? Math.round(bruto * DESCUENTO_IDA_REGRESO) : 0;

        // Comisión del aliado — misma regla que POST /api/reservas en modo aliado.
        let comisionAliado = 0;
        if (aliado) {
            if (esPorPersona) {
                comisionAliado = comisionPorPersona(precioBase, aliado.tipo, {
                    tipo: (servicioAliado?.comisionPorPersonaTipo ?? null) as any,
                    valor: servicioAliado?.comisionPorPersonaValor != null ? Number(servicioAliado.comisionPorPersonaValor) : null,
                });
            } else {
                const pv = preciosAliado.find((p) => p.vehiculoId === vehiculoId);
                if (pv) {
                    const esOlaya = aeropuerto === 'OLAYA_HERRERA';
                    const tipoComision = esOlaya && pv.tipoComisionOlaya != null ? pv.tipoComisionOlaya : pv.tipoComision;
                    const valor = esOlaya && pv.comisionValorOlaya != null ? Number(pv.comisionValorOlaya) : Number(pv.comisionValor);
                    comisionAliado = tipoComision === 'PORCENTAJE'
                        ? Math.round((bruto - descuento) * (valor / 100))
                        : Math.round(valor);
                }
            }
        }
        const subtotal = bruto - descuento + comisionAliado;
        // Bold cobra montos enteros en COP: se redondea la comisión para que el total sea entero.
        // El recargo del 6 % solo aplica al pago con tarjeta (Bold); en efectivo o transferencia no.
        const comisionTarjeta = Math.round(calculateBoldCommission(subtotal));
        const totalTarjeta = subtotal + comisionTarjeta;
        const anticipo = calcularAnticipo(totalTarjeta, comisionTarjeta);
        const comisionBold = formaPago === 'BOLD' ? comisionTarjeta : 0;
        const precioTotal = subtotal + comisionBold;

        const nombreServicio =
            (servicio.nombre as { es: string; en: string })[idioma === 'EN' ? 'en' : 'es'];
        const valores = {
            servicio: nombreServicio,
            vehiculo: vehiculoNombre,
            fecha: fechaSolo,
            hora,
            numeroPasajeros,
            aliado: aliado ? aliado.nombre.trim() : null,
            // false = el aliado no tiene precios propios para este servicio: se usó el precio directo.
            precioDelAliado: aliado ? (esPorPersona || preciosAliado.length > 0) : null,
            desglose: {
                precioBase,
                adicionales: precioAdicionales,
                sillasNinos: sillasNinos * VALOR_SILLA_NINO,
                recargoNocturno,
                // Municipio con el que se calculó: el agente lo compara con lo que dijo el viajero.
                municipio: municipioFinal ? otroMunicipio ?? 'Medellín' : null,
                recargoMunicipio: tarifaMunicipio,
                ...(soloIda ? { tarifaSoloIdaMunicipio: tarifaSoloIda, recargoAeropuerto: precioBase } : {}),
                descuentoIdaRegreso: descuento,
                comisionAliado,
                subtotal,
                comisionTarjeta,
            },
            // Total pagando en efectivo o por transferencia (sin recargo del 6 %).
            totalEfectivo: subtotal,
            // Total pagando con tarjeta por Bold (con recargo del 6 %).
            totalTarjeta,
            // Anticipo del 30 % por Bold (incluye el 6 % sobre lo que paga) y saldo al llegar.
            anticipoBold: anticipo.anticipoCobro,
            // Anticipo del 30 % por transferencia (sin recargo) y saldo al llegar.
            anticipoTransferencia: anticipo.anticipoBase,
            saldoAlLlegar: anticipo.saldo,
        };
        const conAnticipoTransferencia = formaPago === 'TRANSFERENCIA' && anticipoTransferencia;
        const cop = (n: number) => `$${n.toLocaleString('es-CO')}`;
        if (soloConsultar) {
            return NextResponse.json({ success: true, status: 'ok', consulta: true, ...valores });
        }

        const lineasNotas = [
            aliado ? `🤝 Referido por ${aliado.nombre.trim()} (agente de WhatsApp)` : '',
            typeof notas === 'string' && notas.trim() ? notas.trim() : '',
            documento ? `Documento: ${documento}` : '',
            factura ? `Factura electrónica: ${factura}` : '',
            sillasNinos ? `Sillas para niños: ${sillasNinos}` : '',
            descuento ? `Descuento 10 % ida y regreso aeropuerto: -$${descuento.toLocaleString('es-CO')}` : '',
            formaPago === 'EFECTIVO' ? `💵 PAGO EN EFECTIVO el día del servicio: $${subtotal.toLocaleString('es-CO')}` : '',
            conAnticipoTransferencia
                ? `🏦 ANTICIPO 30 % POR TRANSFERENCIA POR VERIFICAR: ${cop(anticipo.anticipoBase)} (Bre-B o Bancolombia). Confirmar la reserva cuando llegue el comprobante. SALDO por cobrar al llegar: ${cop(anticipo.saldo)} (efectivo en pesos o dólares, o tarjeta + 6 %).`
                : formaPago === 'TRANSFERENCIA' ? `🏦 TRANSFERENCIA POR VERIFICAR: ${cop(subtotal)} (Bre-B o Bancolombia). Confirmar la reserva cuando llegue el comprobante.` : '',
        ].filter(Boolean);

        const datos: Record<string, unknown> = buildDatosFromBody({
            ...body,
            aeropuertoNombre: aeropuerto ?? undefined,
            cantidadHoras: cantidadHoras ?? undefined,
            datosDinamicos,
        });
        if (documento) datos.documentoCliente = documento;
        if (factura) datos.facturaElectronica = factura;
        if (sillasNinos) datos.sillasNinos = sillasNinos;
        datos.formaPago = formaPago;
        // saldoPorCobrar es lo que queda por cobrar una vez el equipo verifica la transferencia.
        if (conAnticipoTransferencia) datos.pago = { modalidad: 'TRANSFERENCIA_ANTICIPO_POR_VERIFICAR', montoEsperado: anticipo.anticipoBase, montoPagado: null, anticipoBase: anticipo.anticipoBase, saldoPorCobrar: anticipo.saldo };
        else if (formaPago === 'TRANSFERENCIA') datos.pago = { modalidad: 'TRANSFERENCIA_POR_VERIFICAR', montoEsperado: subtotal, montoPagado: null, saldoPorCobrar: 0 };
        if (formaPago === 'EFECTIVO') datos.pago = { modalidad: 'EFECTIVO_DIA_SERVICIO', montoPagado: 0, saldoPorCobrar: subtotal };

        const responder = (codigo: string) => NextResponse.json({
            success: true,
            status: 'ok',
            codigo,
            formaPago,
            estadoReserva: formaPago === 'EFECTIVO' ? 'CONFIRMADA' : 'PENDIENTE_DE_PAGO',
            url: `${appUrl()}/reservas/confirmar/${codigo}`,
            ...valores,
            // Transferencia: lo que el viajero debe transferir (30 % o total) y lo que queda al llegar.
            ...(formaPago === 'TRANSFERENCIA' ? {
                anticipo: conAnticipoTransferencia,
                montoATransferir: conAnticipoTransferencia ? anticipo.anticipoBase : subtotal,
                saldoTrasTransferencia: conAnticipoTransferencia ? anticipo.saldo : 0,
            } : {}),
            // Compatibilidad con el bot anterior
            precioEstimado: precioTotal,
        });

        // El agente repitió la llamada (la web tardó, o volvió a crear lo que ya había creado): la misma
        // reserva, creada en las últimas 24 horas, se devuelve en vez de duplicarla y cobrarla dos veces.
        // Una corrección llega con reemplazaCodigo.
        if (!body.reemplazaCodigo) {
            const previa = await prisma.reserva.findFirst({
                where: {
                    origen: 'whatsapp_bot',
                    whatsappCliente: String(whatsappCliente).trim(),
                    emailCliente,
                    servicioId: servicio.id,
                    fecha: fechaDate,
                    hora,
                    numeroPasajeros,
                    precioTotal,
                    estado: formaPago === 'EFECTIVO' ? EstadoReserva.CONFIRMED_UNASSIGNED : EstadoReserva.PENDING_PAYMENT,
                    createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
                },
                select: { codigo: true, datos: true },
            });
            const d = (previa?.datos ?? {}) as { formaPago?: string; aeropuertoTipo?: string; pago?: { modalidad?: string } };
            const mismaModalidad = d.pago?.modalidad === (datos.pago as { modalidad?: string } | undefined)?.modalidad;
            if (previa && d.formaPago === formaPago && mismaModalidad && (d.aeropuertoTipo ?? null) === (datos.aeropuertoTipo ?? null)) {
                return responder(previa.codigo);
            }
        }

        const codigo = await generateUniqueCodigo();

        const reservaCreada = await prisma.reserva.create({
            data: {
                codigo,
                nombreCliente: String(nombreCliente).trim(),
                whatsappCliente: String(whatsappCliente).trim(),
                emailCliente,
                servicioId: servicio.id,
                vehiculoId,
                categoriaServicio: categoriaDeServicio(servicio as any),
                modeloPrecio: modeloPrecioDeServicio(servicio as any),
                fecha: fechaDate,
                hora,
                numeroPasajeros,
                idioma: idioma === 'EN' ? 'EN' : 'ES',
                municipio: municipioFinal,
                otroMunicipio,
                municipioConfigId,
                aeropuertoNombre: aeropuerto,
                datos: datos as any,
                notas: lineasNotas.length ? lineasNotas.join('\n') : null,
                precioBase,
                precioAdicionales,
                recargoNocturno,
                tarifaMunicipio,
                descuentoAliado: descuento,
                comisionBold,
                comisionAliado,
                precioTotal,
                // Efectivo: confirmada de una vez, como en el formulario web. Bold y transferencia:
                // pendiente hasta que Bold apruebe o el equipo verifique el comprobante.
                estado: formaPago === 'EFECTIVO' ? EstadoReserva.CONFIRMED_UNASSIGNED : EstadoReserva.PENDING_PAYMENT,
                estadoPago: formaPago === 'EFECTIVO' ? null : EstadoPago.PENDIENTE,
                metodoPago: formaPago === 'BOLD' ? 'TARJETA' : 'EFECTIVO',
                origen: 'whatsapp_bot',
                clientePaga: true,
                esReservaAliado: !!aliado,
                aliadoId: aliado?.id ?? null,
            },
            include: { servicio: true, vehiculo: true, conductor: true, aliado: true, asistentes: true },
        });

        // Mismo correo que envía el formulario web al crear una reserva con pago en Bold
        // ("Reserva recibida"), con copia a la empresa: así el equipo se entera de que la
        // reserva quedó en la plataforma. Bloqueante, como en /api/reservas (en Vercel los
        // envíos en segundo plano se cortan al responder); un fallo de correo no rompe la reserva.
        try {
            const emailLang = idioma === 'EN' ? 'EN' : 'ES';
            if (formaPago === 'EFECTIVO') {
                // Igual que el formulario web con pago en efectivo: confirmación y evento de calendario.
                const { sendReservaConfirmadaEmail } = await import('@/lib/email-service');
                await sendReservaConfirmadaEmail(reservaCreada as any, emailLang, aliado?.email || null);
                try {
                    const { createCalendarEvent } = await import('@/lib/google-calendar-service');
                    const eventId = await createCalendarEvent(reservaCreada as any);
                    if (eventId) await prisma.reserva.update({ where: { id: reservaCreada.id }, data: { googleCalendarEventId: eventId } });
                } catch (calendarError) {
                    console.error('[n8n crear reserva] Error de calendario:', calendarError);
                }
            } else {
                const { sendPendientePagoEmail } = await import('@/lib/email-service');
                await sendPendientePagoEmail(reservaCreada as any, emailLang);
            }
        } catch (emailError) {
            console.error('[n8n crear reserva] Error enviando correo:', emailError);
        }

        return responder(codigo);
    } catch (error) {
        console.error('[n8n crear reserva]', error);
        return NextResponse.json({ success: false, error: 'Error interno del servidor' }, { status: 500 });
    }
}

function appUrl(): string {
    return process.env.NEXT_PUBLIC_APP_URL || 'https://www.medellintransportes.com';
}
