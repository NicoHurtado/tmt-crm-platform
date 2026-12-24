import { describe, it, expect, vi, beforeEach } from 'vitest';

// Base de datos en memoria con lo que usa la agenda. El FOR UPDATE se simula con un candado por fila
// que se suelta al terminar la transacción, igual que en PostgreSQL.
const estado: { vehiculos: any[]; bloqueos: any[]; reservas: any[]; envios: any[] } = { vehiculos: [], bloqueos: [], reservas: [], envios: [] };
let seq = 0;

const cumple = (b: any, w: any = {}): boolean => Object.entries(w).every(([k, c]: [string, any]) => {
    const v = b[k];
    if (c === null || typeof c !== 'object' || c instanceof Date) return v instanceof Date && c instanceof Date ? +v === +c : v === c;
    return Object.entries(c).every(([op, x]: [string, any]) => ({
        not: () => v !== x, lt: () => v < x, gt: () => v > x, gte: () => v >= x, in: () => x.includes(v),
    } as any)[op]());
});
const rellenar = (b: any) => b && ({
    ...b,
    vehiculo: estado.vehiculos.find((v) => v.id === b.vehiculoId),
    reserva: estado.reservas.find((r) => r.id === b.reservaId) ?? null,
    envios: estado.envios.filter((e) => e.bloqueoId === b.id).slice(-1),
});
const DEFECTO = {
    estado: 'POR_CONFIRMAR', origen: 'manual', cliente: '', celular: '', recogida: '', destino: '', pasajeros: 0, valorServicio: null,
    comision: null, conductorReemplazo: '', celularReemplazo: '', notas: null, version: 1, reservaId: null, reservaCodigo: null,
    reservaSnapshot: null, motivoLiberacion: null,
};
const respira = () => new Promise((r) => setTimeout(r, 1));

const modelos = {
    vehiculoFlota: { findUnique: async ({ where }: any) => estado.vehiculos.find((v) => v.id === where.id) ?? null },
    reserva: { findUnique: async ({ where }: any) => estado.reservas.find((r) => r.id === where.id) ?? null },
    envioConductor: { create: async ({ data }: any) => { estado.envios.push({ ...data, createdAt: new Date() }); } },
    bloqueoVehiculo: {
        findUnique: async ({ where }: any) => rellenar(estado.bloqueos.find((b) => b.id === where.id)) ?? null,
        findUniqueOrThrow: async ({ where }: any) => rellenar(estado.bloqueos.find((b) => b.id === where.id)),
        findFirst: async ({ where }: any) => { await respira(); return rellenar(estado.bloqueos.find((b) => cumple(b, where))) ?? null; },
        findMany: async ({ where }: any) => estado.bloqueos.filter((b) => cumple(b, where)).map(rellenar),
        create: async ({ data }: any) => { const b = { ...DEFECTO, ...data, id: `b${++seq}` }; estado.bloqueos.push(b); return rellenar(b); },
        update: async ({ where, data }: any) => {
            const b = estado.bloqueos.find((x) => x.id === where.id);
            Object.assign(b, data, data.version ? { version: b.version + 1 } : {});
            return rellenar(b);
        },
    },
};
const candados = new Map<string, Promise<void>>();
const fakePrisma = {
    ...modelos,
    $transaction: async (fn: any) => {
        const sueltan: (() => void)[] = [];
        const tx = {
            ...modelos,
            $queryRaw: async (_sql: TemplateStringsArray, id: string) => {
                while (candados.has(id)) await candados.get(id);
                let soltar!: () => void;
                candados.set(id, new Promise((r) => { soltar = () => { candados.delete(id); r(); }; }));
                sueltan.push(soltar);
            },
        };
        try { return await fn(tx); } finally { sueltan.forEach((s) => s()); }
    },
};
vi.mock('@/lib/prisma', () => ({ get prisma() { return fakePrisma; } }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
const sesion = vi.fn();
vi.mock('next-auth', () => ({ getServerSession: () => sesion() }));

const servicio = { nombre: { es: 'Traslado aeropuerto' }, esAeropuerto: true, duracion: 'Variable', destinoAutoFill: null };
const reserva = (extra = {}) => ({
    id: 'r1', codigo: 'TMT1', nombreCliente: 'Ana', whatsappCliente: '+573110000000', fecha: new Date('2030-01-10T12:00:00Z'), hora: '15:00',
    datos: { aeropuertoTipo: 'DESDE', aeropuertoNombre: 'JOSE_MARIA_CORDOVA', lugarRecogida: 'El Poblado' }, municipio: 'MEDELLIN', otroMunicipio: null,
    aeropuertoNombre: null, numeroPasajeros: 3, precioTotal: 148400, comisionBold: 8400, comisionAliado: null, notas: null,
    estado: 'CONFIRMED_UNASSIGNED', categoriaServicio: 'AEROPUERTO', servicio, ...extra,
});
const base = { vehiculoId: 'v1', inicio: '2030-01-10T15:00', fin: '2030-01-10T17:00', pasajeros: 2, cliente: 'Luis' };

import { crearBloqueo, actualizarBloqueo, registrarEnvio, sincronizarReservas } from '@/lib/agenda-server';

describe('agenda de vehículos', () => {
    beforeEach(() => {
        candados.clear();
        estado.vehiculos = [
            { id: 'v1', placa: 'AAA111', tipo: 'Van', capacidad: 4, activo: true },
            { id: 'v2', placa: 'BBB222', tipo: 'Bus', capacidad: 20, activo: true },
        ];
        estado.bloqueos = []; estado.reservas = []; estado.envios = [];
        sesion.mockResolvedValue({ user: { email: 'manuela@example.com' } });
    });

    it('rechaza el cruce, permite servicios pegados y otra placa', async () => {
        await crearBloqueo(base, 'm');
        await expect(crearBloqueo({ ...base, inicio: '2030-01-10T16:59', fin: '2030-01-10T18:00' }, 'm')).rejects.toMatchObject({ status: 409 });
        await crearBloqueo({ ...base, inicio: '2030-01-10T17:00', fin: '2030-01-10T18:00' }, 'm');
        await crearBloqueo({ ...base, vehiculoId: 'v2' }, 'm');
        expect(estado.bloqueos).toHaveLength(3);
    });

    it('dos personas guardando a la vez: solo entra una', async () => {
        const r = await Promise.allSettled([crearBloqueo(base, 'a'), crearBloqueo(base, 'b')]);
        expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(estado.bloqueos).toHaveLength(1);
    });

    it('por confirmar y mantenimiento ocupan; cancelado libera y no se revive encima de otro', async () => {
        const m = await crearBloqueo({ ...base, estado: 'MANTENIMIENTO', pasajeros: 0 }, 'm');
        await expect(crearBloqueo(base, 'm')).rejects.toMatchObject({ status: 409 });
        await actualizarBloqueo(m.id, { estado: 'CANCELADO' });
        await crearBloqueo(base, 'm');
        await expect(actualizarBloqueo(m.id, { estado: 'MANTENIMIENTO' })).rejects.toMatchObject({ status: 409 });
    });

    it('valida cupo, horario y vehículo activo', async () => {
        await expect(crearBloqueo({ ...base, pasajeros: 5 }, 'm')).rejects.toMatchObject({ status: 422 });
        await expect(crearBloqueo({ ...base, fin: base.inicio }, 'm')).rejects.toMatchObject({ status: 400 });
        estado.vehiculos[0].activo = false;
        await expect(crearBloqueo(base, 'm')).rejects.toMatchObject({ status: 422 });
    });

    it('reprogramar libera el horario anterior y valida el nuevo', async () => {
        const a = await crearBloqueo(base, 'm');
        await crearBloqueo({ ...base, inicio: '2030-01-10T18:00', fin: '2030-01-10T19:00' }, 'm');
        await expect(actualizarBloqueo(a.id, { inicio: '2030-01-10T18:30', fin: '2030-01-10T20:00' })).rejects.toMatchObject({ status: 409 });
        await actualizarBloqueo(a.id, { inicio: '2030-01-10T16:00', fin: '2030-01-10T18:00' });
        await crearBloqueo({ ...base, inicio: '2030-01-10T15:00', fin: '2030-01-10T16:00' }, 'm');
    });

    it('después de enviado, un cambio pide reenviar y confirmar no', async () => {
        const a = await crearBloqueo(base, 'm');
        expect((await registrarEnvio(a.id, a.version, 'conductor', 'm')).envio).toBe('enviado');
        expect((await actualizarBloqueo(a.id, { estado: 'CONFIRMADO' })).envio).toBe('enviado');
        expect((await actualizarBloqueo(a.id, { recogida: 'Hotel' })).envio).toBe('reenviar');
        expect((await actualizarBloqueo(a.id, { estado: 'CANCELADO' })).envio).toBe('avisar_cancelacion');
    });

    it('un mantenimiento no se envía', async () => {
        const m = await crearBloqueo({ ...base, estado: 'MANTENIMIENTO', pasajeros: 0 }, 'm');
        await expect(registrarEnvio(m.id, 1, 'conductor', 'm')).rejects.toMatchObject({ status: 400 });
    });

    describe('con una reserva de la plataforma', () => {
        const asignar = () => crearBloqueo({ reservaId: 'r1', vehiculoId: 'v1', inicio: '2030-01-10T14:45', fin: '2030-01-10T16:45' }, 'm');
        beforeEach(() => { estado.reservas = [reserva()]; });

        it('copia los datos sin volver a escribirlos y no se asigna dos veces', async () => {
            expect(await asignar()).toMatchObject({
                cliente: 'Ana', pasajeros: 3, recogida: 'Aeropuerto José María Córdova', destino: 'El Poblado',
                valorServicio: 140000, reservaCodigo: 'TMT1', origen: 'reserva',
            });
            await expect(crearBloqueo({ ...base, reservaId: 'r1', vehiculoId: 'v2' }, 'm')).rejects.toMatchObject({ status: 409 });
        });

        it('un cambio de hora mueve el horario y respeta lo ajustado a mano', async () => {
            const a = await asignar();
            await registrarEnvio(a.id, 1, 'conductor', 'm');
            await actualizarBloqueo(a.id, { destino: 'Torre 2, El Poblado' });
            estado.reservas = [reserva({ hora: '17:00' })];
            await sincronizarReservas(new Date('2030-01-01'));
            expect(estado.bloqueos[0]).toMatchObject({ inicio: new Date('2030-01-10T16:45:00-05:00'), fin: new Date('2030-01-10T18:45:00-05:00'), destino: 'Torre 2, El Poblado', version: 3 });
            await sincronizarReservas(new Date('2030-01-01'));
            expect(estado.bloqueos[0].version).toBe(3);
        });

        it('si se cancela o se elimina, libera el vehículo', async () => {
            await asignar();
            estado.reservas = [reserva({ estado: 'CANCELLED' })];
            await sincronizarReservas(new Date('2030-01-01'));
            expect(estado.bloqueos[0]).toMatchObject({ estado: 'CANCELADO', motivoLiberacion: 'La reserva se canceló' });
        });

        it('si se reprograma encima de otro servicio, la suelta y explica por qué', async () => {
            await asignar();
            await crearBloqueo({ ...base, inicio: '2030-01-10T19:00', fin: '2030-01-10T21:00' }, 'm');
            estado.reservas = [reserva({ hora: '19:00' })];
            await sincronizarReservas(new Date('2030-01-01'));
            expect(estado.bloqueos[0].estado).toBe('CANCELADO');
            expect(estado.bloqueos[0].motivoLiberacion).toContain('ya está ocupado');
            expect(estado.bloqueos[1].estado).toBe('POR_CONFIRMAR');
        });
    });

    it('la API exige sesión y devuelve 409 con el cruce', async () => {
        const { POST } = await import('@/app/api/admin/agenda/bloqueos/route');
        const llamar = () => POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(base) }) as any);
        expect((await llamar()).status).toBe(201);
        const r = await llamar();
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ success: false, cruce: { cliente: 'Luis' } });
        sesion.mockResolvedValue(null);
        expect((await llamar()).status).toBe(401);
    });
});
