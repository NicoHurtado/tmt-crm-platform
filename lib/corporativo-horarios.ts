/**
 * Utilidades puras de horarios corporativos (sin Prisma): seguras para el cliente.
 * Colombia no tiene horario de verano, así que la hora local es siempre UTC-5.
 */

export const TZ_COLOMBIA = 'America/Bogota';
const OFFSET_MS = 5 * 3600 * 1000;

export interface HorarioGenerado {
    hora: string;
    /** Punto de recogida (modo PUNTOS); '' en modo AEROPUERTO. */
    lugar: string;
    capacidad: number;
    vehiculo: string;
    activo: boolean;
}

/** Instante → { fecha: 'YYYY-MM-DD', hora: 'HH:mm' } en hora Colombia. */
export function partesColombia(d: Date | string): { fecha: string; hora: string } {
    const iso = new Date(new Date(d).getTime() - OFFSET_MS).toISOString();
    return { fecha: iso.slice(0, 10), hora: iso.slice(11, 16) };
}

/** 'YYYY-MM-DD' de hoy en hora Colombia. */
export const hoyColombia = () => partesColombia(new Date()).fecha;

/** 'YYYY-MM-DD' de mañana en hora Colombia. */
export function mananaColombia(): string {
    return partesColombia(new Date(Date.now() + 24 * 3600 * 1000)).fecha;
}

/** Suma días a una fecha 'YYYY-MM-DD'. */
export function sumarDias(fecha: string, dias: number): string {
    const d = new Date(`${fecha}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}

/** Día de la semana (0 = domingo) de una fecha 'YYYY-MM-DD'. */
export const diaSemana = (fecha: string) => new Date(`${fecha}T12:00:00Z`).getUTCDay();

export const NOMBRES_DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

/** Horario diario: N salidas cada `intervaloMin` minutos desde `horaInicio` (ej. 4 carros cada hora). */
export function generarHorarios(horaInicio: string, cantidad: number, intervaloMin: number, capacidad: number): HorarioGenerado[] {
    const [h, m] = horaInicio.split(':').map(Number);
    return Array.from({ length: cantidad }, (_, i) => {
        const total = h * 60 + m + i * intervaloMin;
        const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
        const mm = String(total % 60).padStart(2, '0');
        return { hora: `${hh}:${mm}`, lugar: '', capacidad, vehiculo: 'Van', activo: true };
    });
}

/** Una salida por cada punto de recogida, todas a la misma hora (ej. Bello, Itagüí… a las 6 p. m.). */
export function generarPuntos(lugares: string[], hora: string, capacidad: number): HorarioGenerado[] {
    const vistos = new Set<string>();
    return lugares
        .map((l) => l.trim())
        .filter((l) => l && !vistos.has(l.toLowerCase()) && vistos.add(l.toLowerCase()))
        .map((lugar) => ({ hora, lugar, capacidad, vehiculo: 'Van', activo: true }));
}

/** Puntos de recogida típicos del Valle de Aburrá (sugerencias del formulario, editables). */
export const PUNTOS_SUGERIDOS = [
    'Estación Niquía (Bello)',
    'Estación Bello',
    'Estación Madera',
    'Estación Caribe',
    'Estación Universidad',
    'Estación Parque Berrío',
    'Estación San Antonio',
    'Estación Industriales',
    'Estación Poblado',
    'Estación Aguacatala',
    'Estación Ayurá (Envigado)',
    'Estación Envigado',
    'Estación Itagüí',
    'Estación Sabaneta',
    'Estación La Estrella',
    'Estación Estadio',
    'Estación San Javier',
];

/** Clave de una salida del horario: el mismo lugar no puede repetir hora. */
export const claveHorario = (h: { lugar?: string | null; hora: string }) => `${(h.lugar ?? '').trim().toLowerCase()}|${h.hora}`;

// ─── Disponibilidad ──────────────────────────────────────────────────────────

export interface ReglasDisponibilidad {
    fechaDesde: string | null;
    fechaHasta: string | null;
    diasSemana: number[];
}

/** ¿Se puede reservar en esta fecha según el rango y los días de la semana? (no mira la hora). */
export function fechaReservable(fecha: string, r: ReglasDisponibilidad): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    if (r.fechaDesde && fecha < r.fechaDesde) return false;
    if (r.fechaHasta && fecha > r.fechaHasta) return false;
    return (r.diasSemana.length ? r.diasSemana : [0, 1, 2, 3, 4, 5, 6]).includes(diaSemana(fecha));
}

/** Próximas `n` fechas reservables a partir de hoy (busca hasta 120 días adelante). */
export function proximasFechas(r: ReglasDisponibilidad, n: number, desde = hoyColombia()): string[] {
    const out: string[] = [];
    let f = r.fechaDesde && r.fechaDesde > desde ? r.fechaDesde : desde;
    for (let i = 0; i < 120 && out.length < n; i++, f = sumarDias(f, 1)) {
        if (r.fechaHasta && f > r.fechaHasta) break;
        if (fechaReservable(f, r)) out.push(f);
    }
    return out;
}

// ─── Aeropuerto y sentido de cada link ───────────────────────────────────────

export type AeropuertoCorp = 'JOSE_MARIA_CORDOVA' | 'OLAYA_HERRERA';
/** DESDE = llegan en vuelo y bajan a la ciudad · HACIA = suben de la ciudad a tomar vuelo. */
export type SentidoCorp = 'DESDE' | 'HACIA';

export const AEROPUERTOS: Record<AeropuertoCorp, { nombre: string; corto: string; slug: string }> = {
    JOSE_MARIA_CORDOVA: { nombre: 'Aeropuerto José María Córdova', corto: 'JMC (Rionegro)', slug: 'jmc' },
    OLAYA_HERRERA: { nombre: 'Aeropuerto Olaya Herrera', corto: 'Olaya Herrera', slug: 'olaya' },
};

export const SENTIDOS: Record<SentidoCorp, { label: string; corto: string; slug: string; vuelo: string }> = {
    DESDE: { label: 'Aeropuerto → ciudad (bajada)', corto: 'Bajada', slug: 'bajada', vuelo: 'la llegada de tu vuelo' },
    HACIA: { label: 'Ciudad → aeropuerto (subida)', corto: 'Subida', slug: 'subida', vuelo: 'la salida de tu vuelo' },
};

// ─── Modo: por hora (aeropuerto) o por punto de recogida (evento) ────────────

/** AEROPUERTO = escogen la hora según su vuelo · PUNTOS = escogen su punto de recogida. */
export type ModoCorp = 'AEROPUERTO' | 'PUNTOS';

export const MODOS: Record<ModoCorp, { label: string; ayuda: string }> = {
    AEROPUERTO: {
        label: 'Aeropuerto · por horas',
        ayuda: 'El funcionario escoge la hora de salida según su vuelo.',
    },
    PUNTOS: {
        label: 'Evento · por puntos de recogida',
        ayuda: 'El funcionario escoge su punto de recogida (ej. Estación Sabaneta, Bello) para ir a o volver de un evento.',
    },
};

/** En modo PUNTOS el lugar fijo es el evento: HACIA = ida (punto → evento) · DESDE = regreso (evento → punto). */
export const SENTIDOS_EVENTO: Record<SentidoCorp, { label: string; corto: string; slug: string }> = {
    HACIA: { label: 'Ida: puntos de recogida → evento', corto: 'Ida', slug: 'ida' },
    DESDE: { label: 'Regreso: evento → puntos de recogida', corto: 'Regreso', slug: 'regreso' },
};

/** Etiqueta corta para listas y badges, ej. "JMC (Rionegro) · Bajada" o "Puntos · Ida". */
export const etiquetaRuta = (a: AeropuertoCorp, s: SentidoCorp, modo: ModoCorp = 'AEROPUERTO') =>
    modo === 'PUNTOS' ? `Puntos · ${SENTIDOS_EVENTO[s].corto}` : `${AEROPUERTOS[a].corto} · ${SENTIDOS[s].corto}`;

/** Sufijo del link para cada combinación, ej. `jmc-bajada` o `ida`. */
export const sufijoLink = (a: AeropuertoCorp, s: SentidoCorp, modo: ModoCorp = 'AEROPUERTO') =>
    modo === 'PUNTOS' ? SENTIDOS_EVENTO[s].slug : `${AEROPUERTOS[a].slug}-${SENTIDOS[s].slug}`;

/** Origen, destino y título por defecto de un link por puntos de recogida. */
export function rutaEventoPorDefecto(s: SentidoCorp, lugarEvento = 'Lugar del evento') {
    return s === 'HACIA'
        ? { origen: 'Puntos de recogida', destino: lugarEvento, titulo: `Transporte a ${lugarEvento}` }
        : { origen: lugarEvento, destino: 'Puntos de recogida', titulo: `Regreso desde ${lugarEvento}` };
}

/** El lugar del evento (lado fijo) de un link por puntos. */
export const lugarEvento = (s: SentidoCorp, origen: string, destino: string) => (s === 'HACIA' ? destino : origen);

/** Desde dónde y hacia dónde va una salida concreta (en modo PUNTOS, el punto reemplaza el lado variable). */
export function rutaDeSalida(
    evento: { modo: ModoCorp; aeropuertoTipo: SentidoCorp; origen: string; destino: string },
    lugar: string | null | undefined
) {
    if (evento.modo !== 'PUNTOS' || !lugar) return { origen: evento.origen, destino: evento.destino };
    return evento.aeropuertoTipo === 'HACIA'
        ? { origen: lugar, destino: evento.destino }
        : { origen: evento.origen, destino: lugar };
}

/** Origen, destino y título por defecto según aeropuerto, sentido y el lugar en la ciudad. */
export function rutaPorDefecto(a: AeropuertoCorp, s: SentidoCorp, ciudad = 'Medellín') {
    const aeropuerto = AEROPUERTOS[a].nombre;
    return s === 'DESDE'
        ? { origen: aeropuerto, destino: ciudad, titulo: `Traslado ${AEROPUERTOS[a].corto} → ${ciudad}` }
        : { origen: ciudad, destino: aeropuerto, titulo: `Traslado ${ciudad} → ${AEROPUERTOS[a].corto}` };
}

/** El punto en la ciudad (no el aeropuerto) de un evento. */
export const ladoCiudad = (s: SentidoCorp, origen: string, destino: string) => (s === 'DESDE' ? destino : origen);
