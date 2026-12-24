// lib/transferencia.ts
//
// Transferencias confirmadas con el comprobante (agente de WhatsApp). La reserva queda
// confirmada y programada, y el equipo revisa después en el banco que el dinero sí entró.
import type { EstadoReserva } from '@prisma/client';
import { getStateLabel } from '@/lib/state-transitions';
import { getDatos } from '@/types/reserva-datos';

export const MODALIDADES_POR_VERIFICAR = ['TRANSFERENCIA_POR_VERIFICAR', 'TRANSFERENCIA_ANTICIPO_POR_VERIFICAR'];

export interface PagoTransferencia {
    modalidad?: string;
    montoEsperado?: number;
    montoPagado?: number | null;
    saldoPorCobrar?: number;
    comprobante?: { numero: string; fecha: string; recibidoEn: string };
    /** `true` = entró al banco, `false` = no entró, ausente = nadie lo ha revisado. */
    verificadaBanco?: boolean;
    verificadaPor?: string;
    verificadaEn?: string;
}

export function pagoDe(datos: unknown): PagoTransferencia {
    const p = getDatos(datos).pago;
    return p && typeof p === 'object' ? (p as PagoTransferencia) : {};
}

type ConPago = { estado: string; datos?: unknown };

const ACTIVOS = ['CONFIRMED_UNASSIGNED', 'CONFIRMED_ASSIGNED', 'IN_PROGRESS', 'COMPLETED'];

/** Confirmada con comprobante, pero todavía nadie revisó el banco. */
export function porVerificarEnBanco(r: ConPago): boolean {
    const p = pagoDe(r.datos);
    return ACTIVOS.includes(r.estado) && !!p.comprobante && p.verificadaBanco === undefined;
}

export function etiquetaReserva(r: ConPago): string {
    const base = getStateLabel(r.estado as EstadoReserva);
    if (porVerificarEnBanco(r)) return `${base} · transferencia por verificar en banco`;
    if (ACTIVOS.includes(r.estado) && pagoDe(r.datos).verificadaBanco === false) return `${base} · transferencia no recibida`;
    return base;
}

/** El mismo comprobante debe dar el mismo número aunque venga con espacios, guiones o ceros a la izquierda. */
export function normalizarComprobante(numero: unknown): string {
    return String(numero ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '').slice(0, 60);
}

/** Fecha del pago: del día de la cotización en adelante, y de hoy o de los dos días anteriores. */
export function fechaPagoValida(fecha: string, creada: Date, ahora = new Date()): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    const dia = (d: Date) => new Date(d.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
    return fecha <= dia(ahora) && fecha >= dia(new Date(ahora.getTime() - 2 * 24 * 3600_000)) && fecha >= dia(creada);
}
