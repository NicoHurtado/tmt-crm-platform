import { describe, it, expect, vi, beforeEach } from 'vitest';

const tx = { pedido: { create: vi.fn() }, reserva: { updateMany: vi.fn() } };
const db = {
    reserva: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
    pedido: { findUnique: vi.fn() },
    $transaction: vi.fn(async (fn: any) => fn(tx)),
};
vi.mock('@/lib/prisma', () => ({ prisma: db }));

// Subtotales 140.000 y 500.000, cada uno con su 6 %.
const R = (codigo: string, precioTotal: number, comisionBold: number, extra = {}) => ({
    id: `id-${codigo}`, codigo, precioTotal, comisionBold, origen: 'whatsapp_bot', estado: 'PENDING_PAYMENT', metodoPago: 'TARJETA',
    whatsappCliente: '+573001234567', nombreCliente: 'Ana', emailCliente: 'ana@example.com', idioma: 'ES', aliadoId: null, pedidoId: null, pedido: null, ...extra,
});

async function llamar(body: unknown, key = 'test-key') {
    const { POST } = await import('@/app/api/n8n/reservas/agrupar/route');
    const res = await POST(new Request('http://localhost/api/n8n/reservas/agrupar', {
        method: 'POST', headers: { 'x-api-key': key }, body: JSON.stringify(body),
    }) as any);
    return { http: res.status, data: await res.json() };
}

describe('POST /api/n8n/reservas/agrupar', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env.N8N_API_KEY = 'test-key';
        process.env.NEXT_PUBLIC_APP_URL = 'https://www.medellintransportes.com';
        db.reserva.findUnique.mockResolvedValue(null);
        db.pedido.findUnique.mockResolvedValue(null);
        tx.pedido.create.mockResolvedValue({ id: 'ped-1' });
        tx.reserva.updateMany.mockResolvedValue({ count: 2 });
        db.reserva.findMany.mockResolvedValue([R('AAA', 148_400, 8_400), R('BBB', 530_000, 30_000)]);
    });

    it('junta las reservas en un pedido y devuelve un solo enlace', async () => {
        const { data } = await llamar({ codigos: ['AAA', 'bbb'], whatsappCliente: '573001234567' });
        expect(data).toMatchObject({ success: true, codigos: ['AAA', 'BBB'], totalTarjeta: 678_400, anticipoBold: 203_520, saldoAlLlegar: 448_000 });
        expect(data.url).toBe(`https://www.medellintransportes.com/reservas/confirmar/${data.codigo}`);
        expect(data.codigo).toMatch(/^PED/);
        expect(tx.pedido.create.mock.calls[0][0].data).toMatchObject({ precioTotal: 678_400, subtotal: 640_000, estadoPago: 'PENDIENTE' });
    });

    it('rechaza reservas de otro viajero, ya pagadas o inexistentes', async () => {
        expect((await llamar({ codigos: ['AAA', 'BBB'], whatsappCliente: '573009999999' })).data.status).toBe('viajero_distinto');
        expect((await llamar({ codigos: ['AAA', 'CCC'] })).data.status).toBe('reserva_no_encontrada');
        expect((await llamar({ codigos: ['AAA'] })).data.status).toBe('faltan_codigos');
        db.reserva.findMany.mockResolvedValue([R('AAA', 148_400, 8_400), R('BBB', 530_000, 30_000, { estado: 'CONFIRMED_UNASSIGNED' })]);
        expect((await llamar({ codigos: ['AAA', 'BBB'] })).data.status).toBe('no_agrupable');
        expect(tx.pedido.create).not.toHaveBeenCalled();
    });

    it('un reintento devuelve el mismo pedido', async () => {
        const en = { pedidoId: 'ped-1', pedido: { codigo: 'PEDX1' } };
        db.reserva.findMany.mockResolvedValue([R('AAA', 148_400, 8_400, en), R('BBB', 530_000, 30_000, en)]);
        db.reserva.count.mockResolvedValue(2);
        expect((await llamar({ codigos: ['AAA', 'BBB'] })).data).toMatchObject({ success: true, codigo: 'PEDX1' });
        expect(tx.pedido.create).not.toHaveBeenCalled();
    });

    it('exige la API key', async () => {
        expect((await llamar({ codigos: ['AAA', 'BBB'] }, 'mala')).http).toBe(401);
    });
});
