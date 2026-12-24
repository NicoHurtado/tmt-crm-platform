// lib/agenda.ts
//
// Reglas de la agenda de vehículos que comparten servidor y pantalla. Sin Prisma.
// Todas las horas se escriben y se leen en hora de Colombia (UTC-5, sin horario de verano).

/**
 * Minutos libres exigidos entre un servicio y el siguiente del mismo vehículo.
 * En 0 hasta que gerencia defina el margen: un servicio puede empezar justo cuando termina otro.
 */
export const MARGEN_MINUTOS = 0;

export type EstadoBloqueo = 'POR_CONFIRMAR' | 'CONFIRMADO' | 'MANTENIMIENTO' | 'CANCELADO';

export const ESTADO_BLOQUEO_LABEL: Record<EstadoBloqueo, string> = {
    POR_CONFIRMAR: 'Por confirmar',
    CONFIRMADO: 'Confirmado',
    MANTENIMIENTO: 'Mantenimiento',
    CANCELADO: 'Cancelado',
};

export interface VehiculoAgenda {
    id: string;
    placa: string;
    tipo: string;
    capacidad: number;
    conductorHabitual: string;
    celularConductor: string;
    vinculacion: 'PROPIO' | 'AFILIADO';
    notas: string | null;
    activo: boolean;
}

/** Conductor de la sección Conductores que se puede escoger al asignar. */
export interface ConductorAgenda {
    id: string;
    nombre: string;
    celular: string;
    placa: string;
}

export type EstadoEnvio = 'sin_enviar' | 'enviado' | 'reenviar' | 'avisar_cancelacion';

export interface BloqueoAgenda {
    id: string;
    vehiculoId: string;
    placa: string;
    estado: EstadoBloqueo;
    inicio: string;
    fin: string;
    origen: string;
    cliente: string;
    celular: string;
    recogida: string;
    destino: string;
    pasajeros: number;
    valorServicio: number | null;
    comision: number | null;
    conductorReemplazo: string;
    celularReemplazo: string;
    notas: string | null;
    version: number;
    reservaId: string | null;
    reservaCodigo: string | null;
    motivoLiberacion: string | null;
    envio: EstadoEnvio;
    ultimoEnvio: { usuario: string; fecha: string } | null;
}

export type EstadoReservaAgenda =
    | 'PENDING_PAYMENT' | 'CONFIRMED_UNASSIGNED' | 'CONFIRMED_ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'PAYMENT_FAILED';

/** Reserva de la plataforma, con o sin vehículo en la agenda. */
export interface ReservaDelDia {
    id: string;
    codigo: string;
    servicio: string;
    inicio: string;
    fin: string;
    horaPendiente: boolean;
    cliente: string;
    celular: string;
    recogida: string;
    destino: string;
    pasajeros: number;
    valorServicio: number | null;
    comision: number | null;
    notas: string | null;
    estado: EstadoReservaAgenda;
    /** Conductor puesto en la reserva; no reserva el horario de ningún vehículo. */
    conductor: { id: string; texto: string } | null;
    /** Horario vigente de la reserva en la agenda, si ya tiene vehículo. */
    asignada: { bloqueoId: string; placa: string } | null;
    /** Por qué volvió a la lista después de haber estado asignada. */
    alerta: string | null;
}

/** "2026-12-24T15:00" (hora de Colombia) → Date. `null` si no es una fecha y hora reales. */
export function desdeHoraColombia(local: unknown): Date | null {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(String(local ?? ''));
    if (!m) return null;
    const d = new Date(`${m[1]}T${m[2]}:00-05:00`);
    return !Number.isNaN(d.getTime()) && aHoraColombia(d) === m[0] ? d : null;
}

/** Date → "2026-12-24T15:00" en hora de Colombia. */
export function aHoraColombia(d: Date | string): string {
    return new Date(new Date(d).getTime() - 5 * 3600_000).toISOString().slice(0, 16);
}

/** Dos horarios se cruzan si cada uno empieza antes de que termine el otro (más el margen). */
export function seCruzan(
    a: { inicio: Date; fin: Date },
    b: { inicio: Date; fin: Date },
    margenMinutos = MARGEN_MINUTOS,
): boolean {
    const m = margenMinutos * 60_000;
    return a.inicio.getTime() < b.fin.getTime() + m && b.inicio.getTime() < a.fin.getTime() + m;
}

/** Duración sugerida en minutos. La persona siempre puede cambiar la hora final. */
export function duracionSugerida(s: {
    categoria?: string | null;
    duracion?: string | null;
    cantidadHoras?: number | null;
}): number {
    const horas = Number(s.cantidadHoras);
    if (horas > 0) return Math.round(horas * 60);
    const texto = String(s.duracion ?? '').toLowerCase().replace(',', '.');
    // "8-10 horas" → 10 h; "60-90 min" → 90 min: se toma el extremo largo para no dejar cruces.
    const m = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|a)\s*(\d+(?:\.\d+)?))?\s*(h|min)/.exec(texto);
    if (m) {
        const minutos = Number(m[2] ?? m[1]) * (m[3] === 'h' ? 60 : 1);
        if (minutos >= 15 && minutos <= 24 * 60) return Math.round(minutos);
    }
    if (/full\s*day|d[ií]a completo/.test(texto)) return 10 * 60;
    if (s.categoria === 'AEROPUERTO') return 90;
    if (s.categoria === 'TRASLADO' || s.categoria === 'MUNICIPAL') return 120;
    if (s.categoria === 'TOUR_PERSONA' || s.categoria === 'COMPARTIDO') return 10 * 60;
    return 4 * 60;
}

/** Conductor que presta el servicio: el de reemplazo si lo hay; si no, el habitual. */
export function conductorDe(
    b: Pick<BloqueoAgenda, 'conductorReemplazo' | 'celularReemplazo'>,
    v: Pick<VehiculoAgenda, 'conductorHabitual' | 'celularConductor'>,
): { nombre: string; celular: string } {
    // Si hay reemplazo sin celular NO se cae al celular del habitual: le llegaría a quien no es.
    if (b.conductorReemplazo.trim()) return { nombre: b.conductorReemplazo.trim(), celular: b.celularReemplazo.trim() };
    return { nombre: v.conductorHabitual, celular: v.celularConductor };
}

export const normalizarPlaca = (placa: string) => placa.toUpperCase().replace(/[\s-]/g, '');

/**
 * Lo que queda en el horario al escoger un conductor: su carro, si aún no hay uno escogido,
 * y sus datos como reemplazo solo cuando no es el conductor habitual de ese carro.
 */
export function alEscogerConductor(c: ConductorAgenda, vehiculos: VehiculoAgenda[], vehiculoId = '') {
    const v = vehiculos.find((x) => (vehiculoId ? x.id === vehiculoId : x.activo && x.placa === c.placa));
    const habitual = !!v && v.conductorHabitual.trim().toLowerCase() === c.nombre.toLowerCase()
        && numeroWhatsApp(v.celularConductor) === numeroWhatsApp(c.celular);
    return {
        vehiculoId: v?.id ?? vehiculoId,
        conductorReemplazo: habitual ? '' : c.nombre,
        celularReemplazo: habitual ? '' : c.celular,
    };
}

/** Capacidad mínima que ha demostrado un carro según los pasajeros de sus servicios; 4 si no tiene ninguno. */
export function estimarCapacidad(pasajeros: number[]): number {
    const orden = [...pasajeros].sort((a, b) => b - a);
    if (!orden.length) return 4;
    // Un grupo grande aislado suele repartirse en varios carros: con muchos servicios debe repetirse.
    const max = orden.length < 20 ? orden[0] : orden.find((n, i) => n <= 4 || orden[i + 1] === n) ?? orden[0];
    return Math.min(100, Math.max(3, max));
}

/** Número para wa.me. Diez dígitos = celular colombiano; "" si no parece un teléfono. */
export function numeroWhatsApp(celular: string): string {
    const n = celular.replace(/\D/g, '');
    if (n.length === 10) return `57${n}`;
    return n.length > 10 && n.length <= 15 ? n : '';
}

/** Sin número abre WhatsApp para escoger el chat o grupo. */
export function linkWhatsApp(mensaje: string, celular = ''): string {
    return `https://wa.me/${numeroWhatsApp(celular)}?text=${encodeURIComponent(mensaje)}`;
}

export function fechaHoraLegible(d: Date | string): string {
    return new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(new Date(d)).replace(/[\u00a0\u202f]/g, ' ');
}

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;

/** Mensaje para el conductor, con la plantilla de la especificación. Omite los datos vacíos. */
export function mensajeConductor(b: BloqueoAgenda, v: VehiculoAgenda): string {
    const cancelado = b.estado === 'CANCELADO';
    const titulo = cancelado
        ? '*Servicio CANCELADO - TMT*'
        : b.envio === 'reenviar' ? '*Servicio actualizado - TMT*' : '*Servicio asignado - TMT*';
    const lineas: [string, string | null][] = [
        ['Conductor', conductorDe(b, v).nombre],
        ['Vehículo', `${v.tipo} - ${v.placa}`],
        ['Inicio', fechaHoraLegible(b.inicio)],
        ['Fin estimado', cancelado ? null : fechaHoraLegible(b.fin)],
        ['Recogida', b.recogida],
        ['Destino', b.destino],
        ['Pasajeros', cancelado || !b.pasajeros ? null : String(b.pasajeros)],
        ['Cliente', b.cliente],
        ['Contacto', cancelado ? null : b.celular],
        ['Valor del servicio', cancelado || b.valorServicio === null ? null : pesos(b.valorServicio)],
        ['Comisión', cancelado || b.comision === null ? null : pesos(b.comision)],
        ['Notas', cancelado ? null : b.notas],
    ];
    return [
        titulo,
        ...lineas.filter(([, valor]) => valor?.trim()).map(([k, valor]) => `${k}: ${valor!.trim()}`),
        cancelado ? 'Este servicio ya no se realiza. Por favor confirme de recibido.' : 'Por favor confirme de recibido.',
    ].join('\n');
}
