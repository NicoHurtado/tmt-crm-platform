import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { EstadoPago, Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getDatos } from '@/types/reserva-datos';
import { pagoDe } from '@/lib/transferencia';

export const dynamic = 'force-dynamic';

/** POST { llego: boolean } — alguien del equipo revisó en el banco si la transferencia entró. */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
    const session = await getServerSession(authOptions);
    if (!session?.user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    try {
        const { llego } = await request.json().catch(() => ({}));
        if (typeof llego !== 'boolean') return NextResponse.json({ error: 'Falta decir si llegó' }, { status: 400 });
        const r = await prisma.reserva.findUnique({ where: { id: params.id } });
        if (!r) return NextResponse.json({ error: 'Reserva no encontrada' }, { status: 404 });
        const pago = pagoDe(r.datos);
        if (!pago.comprobante) return NextResponse.json({ error: 'Esta reserva no tiene un comprobante por verificar' }, { status: 409 });

        const quien = session.user.email || session.user.name || 'admin';
        const datos = { ...getDatos(r.datos), pago: { ...pago, verificadaBanco: llego, verificadaPor: quien, verificadaEn: new Date().toISOString() } };
        const linea = llego
            ? `✅ Transferencia ${pago.comprobante.numero} verificada en el banco por ${quien}.`
            : `⛔ La transferencia ${pago.comprobante.numero} NO aparece en el banco (${quien}). Contactar al cliente.`;
        await prisma.reserva.update({
            where: { id: r.id },
            // El estado de la reserva no cambia: si el dinero no llegó, el equipo decide qué hacer.
            data: {
                estadoPago: llego ? EstadoPago.APROBADO : EstadoPago.RECHAZADO,
                datos: datos as Prisma.InputJsonValue,
                notas: [r.notas, linea].filter(Boolean).join('\n'),
            },
        });
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error verificando transferencia:', error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}
