import { describe, it, expect, vi } from 'vitest';

const { findMany, conductores, flota, crear } = vi.hoisted(() => ({ findMany: vi.fn(), conductores: vi.fn(), flota: vi.fn(), crear: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
    prisma: { reserva: { findMany }, conductor: { findMany: conductores }, vehiculoFlota: { findMany: flota, createMany: crear } },
}));

import { conductoresDeAgenda, reservasDelRango } from '@/lib/agenda-server';
import { alEscogerConductor, estimarCapacidad, type VehiculoAgenda } from '@/lib/agenda';

const reserva = (extra: object) => ({
    id: 'r', codigo: 'RES1', fecha: new Date('2026-12-24T12:00:00Z'), hora: '09:00', nombreCliente: 'Ana', whatsappCliente: '300',
    numeroPasajeros: 2, precioTotal: 100, comisionBold: 0, comisionAliado: 0, datos: {}, notas: null, categoriaServicio: 'AEROPUERTO',
    servicio: { nombre: { es: 'Traslado' }, duracion: null }, conductor: null, bloqueosVehiculo: [], ...extra,
});

describe('reservas de la agenda', () => {
    it('trae todos los estados menos canceladas y dice cuáles ya tienen vehículo', async () => {
        findMany.mockResolvedValue([
            reserva({ hora: '15:00', estado: 'COMPLETED', conductor: { id: 'c1', nombre: 'Luis ', placa: 'aaa-111' } }),
            reserva({ hora: '07:00', estado: 'PENDING_PAYMENT', bloqueosVehiculo: [{ id: 'b1', estado: 'CONFIRMADO', motivoLiberacion: null, vehiculo: { placa: 'BBB222' } }] }),
            reserva({ hora: '08:00', estado: 'CONFIRMED_UNASSIGNED', bloqueosVehiculo: [{ id: 'b2', estado: 'CANCELADO', motivoLiberacion: 'Cambió', vehiculo: { placa: 'BBB222' } }] }),
        ]);
        const r = await reservasDelRango(new Date('2026-12-24T05:00:00Z'), new Date('2026-12-25T05:00:00Z'));
        expect(findMany.mock.calls[0][0].where.estado).toEqual({ not: 'CANCELLED' });
        expect(r.map((x) => [x.estado, x.asignada, x.conductor, x.alerta])).toEqual([
            ['PENDING_PAYMENT', { bloqueoId: 'b1', placa: 'BBB222' }, null, null],
            ['CONFIRMED_UNASSIGNED', null, null, 'Cambió'],
            ['COMPLETED', null, { id: 'c1', texto: 'Luis · AAA111' }, null],
        ]);
    });
});

describe('conductores en la agenda', () => {
    it('trae los activos y agrega solo los carros que falten', async () => {
        conductores.mockResolvedValue([
            { id: 'c1', nombre: ' Luis  Gil ', telefono: '3001112233', whatsapp: '+3001112233', placa: 'aaa 111' },
            { id: 'c2', nombre: 'Ana', telefono: '+57 300 4445566', whatsapp: '', placa: 'BBB-222' },
            { id: 'c3', nombre: 'Pedro', telefono: '3007778899', whatsapp: '', placa: 'BBB222' },
            { id: 'c4', nombre: 'Sin placa', telefono: '3007770000', whatsapp: '', placa: '-' },
        ]);
        flota.mockResolvedValue([{ placa: 'AAA111' }]);
        findMany.mockResolvedValue([{ conductorId: 'c2', numeroPasajeros: 2 }, { conductorId: 'c3', numeroPasajeros: 9 }]);
        const r = await conductoresDeAgenda();
        expect(conductores.mock.calls[0][0].where).toEqual({ activo: true });
        expect(r.map((c) => c.nombre)).toEqual(['Ana', 'Luis Gil', 'Pedro', 'Sin placa']);
        expect(crear).toHaveBeenCalledTimes(1);
        expect(crear.mock.calls[0][0].data).toMatchObject([{ placa: 'BBB222', capacidad: 9, tipo: 'Van', conductorHabitual: 'Ana' }]);

        flota.mockResolvedValue([{ placa: 'AAA111' }, { placa: 'BBB222' }]);
        await conductoresDeAgenda();
        expect(crear).toHaveBeenCalledTimes(1);
    });

    it('al escoger conductor propone su carro y solo lo pone de reemplazo si no es el habitual', () => {
        const v = (id: string, placa: string, conductorHabitual: string, celularConductor: string) =>
            ({ id, placa, conductorHabitual, celularConductor, activo: true }) as VehiculoAgenda;
        const carros = [v('v1', 'AAA111', 'Luis', '+573001112233'), v('v2', 'BBB222', 'Ana', '3004445566')];
        const luis = { id: 'c1', nombre: 'Luis', celular: '3001112233', placa: 'AAA111' };
        expect(alEscogerConductor(luis, carros)).toEqual({ vehiculoId: 'v1', conductorReemplazo: '', celularReemplazo: '' });
        expect(alEscogerConductor(luis, carros, 'v2')).toEqual({ vehiculoId: 'v2', conductorReemplazo: 'Luis', celularReemplazo: '3001112233' });
    });

    it('estima la capacidad sin dejarse llevar por un grupo aislado', () => {
        expect(estimarCapacidad([])).toBe(4);
        expect(estimarCapacidad([1, 2])).toBe(3);
        expect(estimarCapacidad([...Array(20).fill(10), 15, 15, 50])).toBe(15);
    });
});
