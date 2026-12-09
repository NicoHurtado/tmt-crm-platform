// lib/pago-grupo.ts
//
// Pago único de varios servicios creados por el agente de WhatsApp.
//
// Cada servicio sigue siendo una reserva aparte (para asignarle conductor); un Pedido (PED…) las
// agrupa y se paga con un solo cobro en Bold: el total (orderId `PED…`) o el anticipo del 30 %
// (orderId `PED…-A30`). Los montos del grupo son la suma de los de cada reserva, para que el
// anticipo y el saldo que quedan anotados en cada una cuadren con lo que se cobró.
import { calcularAnticipo, cambiosPorAnticipo, datosPagoTotal } from '@/lib/anticipo';

interface ReservaConPrecio {
    precioTotal: unknown;
    comisionBold: unknown;
}

export interface TotalesGrupo {
    precioTotal: number;
    comisionBold: number;
    subtotal: number;
    anticipoCobro: number;
    anticipoBase: number;
    saldo: number;
}

export function totalesGrupo(reservas: ReservaConPrecio[]): TotalesGrupo {
    return reservas.reduce<TotalesGrupo>((acc, r) => {
        const total = Math.round(Number(r.precioTotal));
        const comision = Math.round(Number(r.comisionBold ?? 0));
        const a = calcularAnticipo(total, comision);
        return {
            precioTotal: acc.precioTotal + total,
            comisionBold: acc.comisionBold + comision,
            subtotal: acc.subtotal + a.subtotal,
            anticipoCobro: acc.anticipoCobro + a.anticipoCobro,
            anticipoBase: acc.anticipoBase + a.anticipoBase,
            saldo: acc.saldo + a.saldo,
        };
    }, { precioTotal: 0, comisionBold: 0, subtotal: 0, anticipoCobro: 0, anticipoBase: 0, saldo: 0 });
}

/**
 * Constancia del pago en cada reserva del pedido (la lee n8n y la ve el equipo): su parte del
 * anticipo y su saldo, o su parte del total. Solo aplica a los pedidos del agente de WhatsApp.
 */
export function constanciaPagoGrupo(
    reservas: Array<ReservaConPrecio & { id: string; origen?: string | null; datos: unknown; notas: string | null }>,
    esAnticipo: boolean
): Array<{ id: string; data: { datos: Record<string, unknown>; notas?: string } }> {
    return reservas
        .filter((r) => esAnticipo || r.origen === 'whatsapp_bot')
        .map((r) => {
            if (esAnticipo) {
                const { datos, notas } = cambiosPorAnticipo(r);
                return { id: r.id, data: { datos, notas } };
            }
            return { id: r.id, data: { datos: datosPagoTotal(r.datos, Math.round(Number(r.precioTotal))) } };
        });
}
