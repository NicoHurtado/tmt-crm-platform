import { describe, it, expect, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { reserva: { findMany } } }));

import { reservasDelRango } from '@/lib/agenda-server';

const reserva = (extra: object) => ({
    id: 'r', codigo: 'RES1', fecha: new Date('2026-12-24T12:00:00Z'), hora: '09:00', nombreCliente: 'Ana', whatsappCliente: '300',
    numeroPasajeros: 2, precioTotal: 100, comisionBold: 0, comisionAliado: 0, datos: {}, notas: null, categoriaServicio: 'AEROPUERTO',
    servicio: { nombre: { es: 'Traslado' }, duracion: null }, conductor: null, bloqueosVehiculo: [], ...extra,
});

describe('reservas de la agenda', () => {
    it('trae todos los estados menos canceladas y dice cuáles ya tienen vehículo', async () => {
        findMany.mockResolvedValue([
            reserva({ hora: '15:00', estado: 'COMPLETED', conductor: { nombre: 'Luis ', placa: 'AAA111' } }),
            reserva({ hora: '07:00', estado: 'PENDING_PAYMENT', bloqueosVehiculo: [{ id: 'b1', estado: 'CONFIRMADO', motivoLiberacion: null, vehiculo: { placa: 'BBB222' } }] }),
            reserva({ hora: '08:00', estado: 'CONFIRMED_UNASSIGNED', bloqueosVehiculo: [{ id: 'b2', estado: 'CANCELADO', motivoLiberacion: 'Cambió', vehiculo: { placa: 'BBB222' } }] }),
        ]);
        const r = await reservasDelRango(new Date('2026-12-24T05:00:00Z'), new Date('2026-12-25T05:00:00Z'));
        expect(findMany.mock.calls[0][0].where.estado).toEqual({ not: 'CANCELLED' });
        expect(r.map((x) => [x.estado, x.asignada, x.conductor, x.alerta])).toEqual([
            ['PENDING_PAYMENT', { bloqueoId: 'b1', placa: 'BBB222' }, null, null],
            ['CONFIRMED_UNASSIGNED', null, null, 'Cambió'],
            ['COMPLETED', null, 'Luis · AAA111', null],
        ]);
    });
});
