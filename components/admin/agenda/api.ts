import type { BloqueoAgenda, ConductorAgenda, EstadoBloqueo, EstadoReservaAgenda, ReservaDelDia, VehiculoAgenda } from '@/lib/agenda'

export interface DatosAgenda {
  vehiculos: VehiculoAgenda[]
  conductores: ConductorAgenda[]
  bloqueos: BloqueoAgenda[]
  reservas: ReservaDelDia[]
}

/** Llama a la API de la agenda. Lanza un Error con el mensaje listo para mostrar. */
export async function agendaApi<T>(ruta: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/agenda${ruta}`, {
    method,
    cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo conectar con la agenda')
  return json.data as T
}

export const mensajeError = (e: unknown) => (e instanceof Error ? e.message : 'Algo falló')

export const COLOR_ESTADO: Record<EstadoBloqueo, string> = {
  POR_CONFIRMAR: 'bg-amber-100 text-amber-900 border-amber-300',
  CONFIRMADO: 'bg-green-100 text-green-900 border-green-300',
  MANTENIMIENTO: 'bg-neutral-200 text-neutral-700 border-neutral-300',
  CANCELADO: 'bg-red-50 text-red-700 border-red-200',
}

export const ESTADO_RESERVA: Record<EstadoReservaAgenda, { texto: string; color: string }> = {
  PENDING_PAYMENT: { texto: 'Pendiente de pago', color: 'bg-amber-100 text-amber-900' },
  PAYMENT_FAILED: { texto: 'Pago fallido', color: 'bg-red-50 text-red-700' },
  CONFIRMED_UNASSIGNED: { texto: 'Confirmada', color: 'bg-blue-100 text-blue-900' },
  CONFIRMED_ASSIGNED: { texto: 'Confirmada', color: 'bg-blue-100 text-blue-900' },
  IN_PROGRESS: { texto: 'En curso', color: 'bg-purple-100 text-purple-900' },
  COMPLETED: { texto: 'Terminada', color: 'bg-green-100 text-green-900' },
  CANCELLED: { texto: 'Cancelada', color: 'bg-neutral-200 text-neutral-700' },
}

export const horaCorta = (d: string) =>
  new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit', hour12: true })
    .format(new Date(d))
    .replace(/[\u00a0\u202f]/g, ' ')
