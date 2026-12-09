// app/api/n8n/reservas/agrupar/route.ts
//
// Junta en un Pedido (PED…) varias reservas que el agente de WhatsApp acaba de crear con pago en
// Bold, para enviar UN solo enlace por el total del paquete o por el 30 % de anticipo.
// Body: { codigos: string[], whatsappCliente?: string }
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { checkApiKey, unauthorized } from '../../_auth';
import { totalesGrupo } from '@/lib/pago-grupo';

export const dynamic = 'force-dynamic';

const MAX_RESERVAS = 10;

function fail(error: string, status: string, http = 400) {
    return NextResponse.json({ success: false, error, status }, { status: http });
}

const digitos = (s: unknown) => String(s ?? '').replace(/\D/g, '');

async function codigoPedidoUnico(): Promise<string> {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let intento = 0; intento < 20; intento++) {
        let codigo = 'PED';
        for (let i = 0; i < 5; i++) codigo += chars.charAt(crypto.randomInt(0, chars.length));
        const [r, p] = await Promise.all([
            prisma.reserva.findUnique({ where: { codigo }, select: { id: true } }),
            prisma.pedido.findUnique({ where: { codigo }, select: { id: true } }),
        ]);
        if (!r && !p) return codigo;
    }
    throw new Error('No se pudo generar un código único');
}

export async function POST(request: NextRequest) {
    if (!checkApiKey(request)) return unauthorized();

    try {
        const body = await request.json();
        const codigos: string[] = Array.isArray(body.codigos)
            ? Array.from(new Set<string>(body.codigos.map((c: unknown) => String(c).trim().toUpperCase()).filter(Boolean)))
            : [];
        if (codigos.length < 2) return fail('Se necesitan al menos 2 códigos de reserva', 'faltan_codigos');
        if (codigos.length > MAX_RESERVAS) return fail(`Máximo ${MAX_RESERVAS} reservas por pago`, 'demasiadas');

        const reservas = await prisma.reserva.findMany({
            where: { codigo: { in: codigos } },
            include: { pedido: { select: { codigo: true } } },
            orderBy: [{ fecha: 'asc' }, { hora: 'asc' }],
        });
        const faltan = codigos.filter((c) => !reservas.some((r) => r.codigo === c));
        if (faltan.length) return fail(`No existen las reservas: ${faltan.join(', ')}`, 'reserva_no_encontrada');

        const primera = reservas[0];
        const whatsapp = digitos(body.whatsappCliente) || digitos(primera.whatsappCliente);
        if (reservas.some((r) => digitos(r.whatsappCliente) !== whatsapp)) {
            return fail('Las reservas no son del mismo viajero', 'viajero_distinto');
        }
        const noAptas = reservas.filter((r) => r.origen !== 'whatsapp_bot' || r.estado !== 'PENDING_PAYMENT' || r.metodoPago !== 'TARJETA');
        if (noAptas.length) {
            return fail(`Solo se agrupan reservas pendientes de pago por Bold. Revisar: ${noAptas.map((r) => r.codigo).join(', ')}`, 'no_agrupable');
        }

        const t = totalesGrupo(reservas);
        const responder = (codigo: string) => NextResponse.json({
            success: true,
            status: 'ok',
            codigo,
            codigos: reservas.map((r) => r.codigo),
            url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://www.medellintransportes.com'}/reservas/confirmar/${codigo}`,
            totalTarjeta: t.precioTotal,
            anticipoBold: t.anticipoCobro,
            saldoAlLlegar: t.saldo,
        });

        // Reintento del agente: si ya están juntas en el mismo pedido, se devuelve ese.
        const pedidos = new Set(reservas.map((r) => r.pedidoId));
        if (pedidos.size === 1 && primera.pedidoId && primera.pedido) {
            const enPedido = await prisma.reserva.count({ where: { pedidoId: primera.pedidoId } });
            if (enPedido === reservas.length) return responder(primera.pedido.codigo);
        }
        if (reservas.some((r) => r.pedidoId)) return fail('Alguna reserva ya pertenece a otro pago', 'ya_agrupada');

        const codigo = await codigoPedidoUnico();
        const mismoAliado = reservas.every((r) => r.aliadoId === primera.aliadoId) ? primera.aliadoId : null;
        await prisma.$transaction(async (tx) => {
            const pedido = await tx.pedido.create({
                data: {
                    codigo,
                    nombreCliente: primera.nombreCliente,
                    whatsappCliente: primera.whatsappCliente,
                    emailCliente: primera.emailCliente,
                    idioma: primera.idioma,
                    subtotal: t.subtotal,
                    comisionBold: t.comisionBold,
                    precioTotal: t.precioTotal,
                    estadoPago: 'PENDIENTE',
                    metodoPago: 'TARJETA',
                    aliadoId: mismoAliado,
                    esReservaAliado: !!mismoAliado,
                },
            });
            const r = await tx.reserva.updateMany({
                where: { id: { in: reservas.map((x) => x.id) }, pedidoId: null, estado: 'PENDING_PAYMENT' },
                data: { pedidoId: pedido.id, esPedido: true },
            });
            // Otra petición o un pago se adelantó: se deshace todo.
            if (r.count !== reservas.length) throw new Error('Las reservas cambiaron mientras se agrupaban');
        });

        return responder(codigo);
    } catch (error) {
        console.error('[n8n agrupar reservas]', error);
        return NextResponse.json({ success: false, error: 'Error interno del servidor' }, { status: 500 });
    }
}
