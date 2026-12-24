import { NextRequest, NextResponse } from 'next/server';
import { EstadoPago, EstadoReserva, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { canTransitionTo } from '@/lib/state-transitions';
import { getDatos } from '@/types/reserva-datos';
import { MODALIDADES_POR_VERIFICAR, fechaPagoValida, normalizarComprobante, pagoDe } from '@/lib/transferencia';
import { checkApiKey, unauthorized } from '../../_auth';

export const dynamic = 'force-dynamic';

const rechazo = (status: string, error: string, extra = {}) =>
    NextResponse.json({ success: false, status, error, ...extra });

const soloDigitos = (t: unknown) => String(t ?? '').replace(/\D/g, '').slice(-10);

/**
 * POST /api/n8n/reservas/transferencia
 * El agente ya leyó el comprobante y revisó cuenta, titular y estado. Aquí se validan los datos
 * que no pueden depender del modelo: que las reservas sean de ese viajero, que el monto alcance,
 * que la fecha sirva y que ese comprobante no se haya usado antes. Si todo cuadra, confirma.
 *
 * Body: { codigos: string[], whatsappCliente, numeroComprobante, monto, fechaPago: 'YYYY-MM-DD' }
 */
export async function POST(request: NextRequest) {
    if (!checkApiKey(request)) return unauthorized();
    try {
        const body = await request.json().catch(() => ({}));
        const codigos: string[] = (Array.isArray(body.codigos) ? body.codigos : [body.codigo])
            .map((c: unknown) => String(c ?? '').trim().toUpperCase())
            .filter((c: string, i: number, todos: string[]) => c && todos.indexOf(c) === i);
        const numero = normalizarComprobante(body.numeroComprobante);
        const monto = Number(body.monto);
        const fechaPago = String(body.fechaPago ?? '');
        if (!codigos.length || codigos.length > 10) return rechazo('faltan_codigos', 'Falta el código de la reserva');
        if (numero.length < 4) return rechazo('comprobante_ilegible', 'No se lee el número del comprobante');
        if (!(monto > 0)) return rechazo('monto_ilegible', 'No se lee el monto');

        const reservas = await prisma.reserva.findMany({ where: { codigo: { in: codigos } } });
        if (reservas.length !== codigos.length) return rechazo('reserva_no_encontrada', 'No existe alguna de las reservas');
        const cliente = soloDigitos(body.whatsappCliente);
        if (!cliente || reservas.some((r) => soloDigitos(r.whatsappCliente) !== cliente)) {
            return rechazo('viajero_distinto', 'La reserva es de otro número');
        }

        const ok = (repetida: boolean) => {
            const saldo = reservas.reduce((s, r) => s + (Number(pagoDe(r.datos).saldoPorCobrar) || 0), 0);
            return NextResponse.json({ success: true, status: 'ok', repetida, codigos, monto, saldoPorCobrar: saldo });
        };
        // Reintento de la misma llamada: ya quedó confirmada con este comprobante.
        if (reservas.every((r) => pagoDe(r.datos).comprobante?.numero === numero)) return ok(true);

        if (reservas.some((r) => !MODALIDADES_POR_VERIFICAR.includes(pagoDe(r.datos).modalidad ?? '')
            || !canTransitionTo(r.estado, EstadoReserva.CONFIRMED_UNASSIGNED))) {
            return rechazo('no_confirmable', 'La reserva no está esperando una transferencia');
        }
        const esperado = reservas.reduce((s, r) => s + (Number(pagoDe(r.datos).montoEsperado) || 0), 0);
        if (!(esperado > 0)) return rechazo('no_confirmable', 'La reserva no tiene un monto por transferir');
        if (monto < esperado) return rechazo('monto_insuficiente', 'El monto es menor al que se debía transferir', { esperado, monto });
        const creada = new Date(Math.min(...reservas.map((r) => r.createdAt.getTime())));
        if (!fechaPagoValida(fechaPago, creada)) return rechazo('fecha_no_valida', 'La fecha del comprobante no corresponde');

        const recibidoEn = new Date().toISOString();
        try {
            await prisma.$transaction(async (tx) => {
                // El número es único en la tabla: si dos mensajes llegan a la vez, solo uno confirma.
                await tx.comprobanteTransferencia.create({ data: { numero, codigos, monto, fechaPago } });
                for (const r of reservas) {
                    const pago = pagoDe(r.datos);
                    const datos = { ...getDatos(r.datos), pago: { ...pago, montoPagado: pago.montoEsperado, comprobante: { numero, fecha: fechaPago, recibidoEn } } };
                    const linea = `🏦 Comprobante ${numero} del ${fechaPago} recibido por WhatsApp. VERIFICAR EN EL BANCO antes del servicio.`;
                    const { count } = await tx.reserva.updateMany({
                        where: { id: r.id, estado: EstadoReserva.PENDING_PAYMENT },
                        data: {
                            estado: EstadoReserva.CONFIRMED_UNASSIGNED,
                            estadoPago: EstadoPago.PROCESANDO,
                            datos: datos as Prisma.InputJsonValue,
                            notas: [r.notas, linea].filter(Boolean).join('\n'),
                        },
                    });
                    if (count !== 1) throw new Error('RESERVA_CAMBIO');
                }
            });
        } catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                return rechazo('comprobante_usado', 'Ese comprobante ya se usó en otra reserva');
            }
            if (e instanceof Error && e.message === 'RESERVA_CAMBIO') {
                return rechazo('no_confirmable', 'La reserva cambió mientras se confirmaba');
            }
            throw e;
        }

        await avisarConfirmacion(codigos);
        return ok(false);
    } catch (error) {
        console.error('[n8n transferencia]', error);
        return NextResponse.json({ success: false, error: 'Error interno del servidor' }, { status: 500 });
    }
}

/** Correo y calendario, como en cualquier reserva confirmada. Un fallo aquí no deshace la confirmación. */
async function avisarConfirmacion(codigos: string[]) {
    const reservas = await prisma.reserva.findMany({
        where: { codigo: { in: codigos } },
        include: { servicio: true, vehiculo: true, conductor: true, aliado: true, asistentes: true },
    });
    for (const r of reservas) {
        try {
            const { sendReservaConfirmadaEmail } = await import('@/lib/email-service');
            await sendReservaConfirmadaEmail(r as any, r.idioma, r.aliado?.email || null);
        } catch (e) {
            console.error('[n8n transferencia] Error de correo:', e);
        }
        if (r.googleCalendarEventId) continue;
        try {
            const { createCalendarEvent } = await import('@/lib/google-calendar-service');
            const eventId = await createCalendarEvent(r as any);
            if (eventId) await prisma.reserva.update({ where: { id: r.id }, data: { googleCalendarEventId: eventId } });
        } catch (e) {
            console.error('[n8n transferencia] Error de calendario:', e);
        }
    }
}
