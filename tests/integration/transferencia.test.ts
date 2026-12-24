import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import { etiquetaReserva, fechaPagoValida, normalizarComprobante } from '@/lib/transferencia';

const tx = { comprobanteTransferencia: { create: vi.fn() }, reserva: { updateMany: vi.fn() } };
const db = {
    reserva: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(async (fn: any) => fn(tx)),
};
vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
const sesion = vi.fn();
vi.mock('next-auth', () => ({ getServerSession: () => sesion() }));
const correo = vi.fn();
vi.mock('@/lib/email-service', () => ({ sendReservaConfirmadaEmail: correo }));
vi.mock('@/lib/google-calendar-service', () => ({ createCalendarEvent: vi.fn(async () => 'ev1') }));

const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const R = (extra: any = {}) => ({
    id: 'r1', codigo: 'AAA', estado: 'PENDING_PAYMENT', whatsappCliente: '+57 300 123 4567', notas: null, createdAt: new Date(), idioma: 'ES', aliado: null,
    datos: { pago: { modalidad: 'TRANSFERENCIA_ANTICIPO_POR_VERIFICAR', montoEsperado: 42000, montoPagado: null, saldoPorCobrar: 98000 } }, ...extra,
});
const bien = { codigos: ['aaa'], whatsappCliente: '573001234567', numeroComprobante: 'M-000123', monto: 42000, fechaPago: hoy };

async function llamar(body: unknown, key = 'test-key') {
    const { POST } = await import('@/app/api/n8n/reservas/transferencia/route');
    const res = await POST(new Request('http://localhost/x', { method: 'POST', headers: { 'x-api-key': key }, body: JSON.stringify(body) }) as any);
    return { http: res.status, data: await res.json() };
}

describe('transferencia con comprobante', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env.N8N_API_KEY = 'test-key';
        db.reserva.findMany.mockResolvedValue([R()]);
        tx.reserva.updateMany.mockResolvedValue({ count: 1 });
        tx.comprobanteTransferencia.create.mockResolvedValue({});
    });

    it('confirma la reserva y la deja por verificar en el banco', async () => {
        const { data } = await llamar(bien);
        expect(data).toMatchObject({ success: true, repetida: false, codigos: ['AAA'], saldoPorCobrar: 98000 });
        const cambio = tx.reserva.updateMany.mock.calls[0][0].data;
        expect(cambio).toMatchObject({ estado: 'CONFIRMED_UNASSIGNED', estadoPago: 'PROCESANDO' });
        expect(etiquetaReserva(cambio)).toBe('Confirmada · Sin Asignar · transferencia por verificar en banco');
        expect(correo).toHaveBeenCalledTimes(1);
    });

    it('no confirma si algo no cuadra', async () => {
        expect((await llamar({ ...bien, monto: 41999 })).data).toMatchObject({ status: 'monto_insuficiente', esperado: 42000 });
        expect((await llamar({ ...bien, whatsappCliente: '573009999999' })).data.status).toBe('viajero_distinto');
        expect((await llamar({ ...bien, numeroComprobante: '' })).data.status).toBe('comprobante_ilegible');
        expect((await llamar({ ...bien, fechaPago: '2020-01-01' })).data.status).toBe('fecha_no_valida');
        db.reserva.findMany.mockResolvedValue([R({ estado: 'CANCELLED' })]);
        expect((await llamar(bien)).data.status).toBe('no_confirmable');
        db.reserva.findMany.mockResolvedValue([R({ datos: { pago: { modalidad: 'ANTICIPO_30' } } })]);
        expect((await llamar(bien)).data.status).toBe('no_confirmable');
        expect(tx.reserva.updateMany).not.toHaveBeenCalled();
        expect((await llamar(bien, 'mala')).http).toBe(401);
    });

    it('un comprobante no sirve para dos reservas, y un reintento no duplica', async () => {
        tx.comprobanteTransferencia.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('x', { code: 'P2002', clientVersion: '5' }));
        expect((await llamar(bien)).data.status).toBe('comprobante_usado');
        expect(correo).not.toHaveBeenCalled();
        db.reserva.findMany.mockResolvedValue([R({ estado: 'CONFIRMED_UNASSIGNED', datos: { pago: { comprobante: { numero: 'M000123' }, saldoPorCobrar: 98000 } } })]);
        expect((await llamar(bien)).data).toMatchObject({ success: true, repetida: true });
        expect(correo).not.toHaveBeenCalled();
    });

    it('normaliza el número y valida la fecha', () => {
        expect(normalizarComprobante(' 000-123 45 ')).toBe('12345');
        const ahora = new Date('2026-12-24T15:00:00Z');
        const creada = new Date('2026-12-23T15:00:00Z');
        expect(fechaPagoValida('2026-12-24', creada, ahora)).toBe(true);
        expect(fechaPagoValida('2026-12-22', creada, ahora)).toBe(false);
        expect(fechaPagoValida('2026-12-25', creada, ahora)).toBe(false);
        expect(fechaPagoValida('2026-12-21', new Date('2026-12-01'), ahora)).toBe(false);
    });

    it('el equipo marca si llegó al banco', async () => {
        const { POST } = await import('@/app/api/admin/reservas/[id]/verificar-transferencia/route');
        const marcar = (llego: boolean) => POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ llego }) }) as any, { params: { id: 'r1' } });
        sesion.mockResolvedValue(null);
        expect((await marcar(true)).status).toBe(401);
        sesion.mockResolvedValue({ user: { email: 'equipo@example.com' } });
        db.reserva.findUnique.mockResolvedValue(R({ estado: 'CONFIRMED_ASSIGNED', datos: { pago: { comprobante: { numero: 'M1', fecha: hoy } } } }));
        expect((await marcar(false)).status).toBe(200);
        const data = db.reserva.update.mock.calls[0][0].data;
        expect(data.estadoPago).toBe('RECHAZADO');
        expect(data.estado).toBeUndefined();
        expect(etiquetaReserva({ estado: 'CONFIRMED_ASSIGNED', datos: data.datos })).toContain('transferencia no recibida');
    });
});
