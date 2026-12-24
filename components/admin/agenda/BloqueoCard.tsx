'use client'

import { MessageCircle, Pencil, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ESTADO_BLOQUEO_LABEL, conductorDe, fechaHoraLegible, type BloqueoAgenda, type VehiculoAgenda } from '@/lib/agenda'
import { COLOR_ESTADO, horaCorta } from './api'

interface Props {
  bloqueo: BloqueoAgenda
  vehiculo: VehiculoAgenda
  onEditar?: () => void
  onCancelar?: () => void
  onEnviar: () => void
}

const TEXTO_BOTON = {
  sin_enviar: 'Enviar al conductor', enviado: 'Enviar otra vez',
  reenviar: 'Reenviar: cambió', avisar_cancelacion: 'Avisar cancelación',
} as const

/** Vista previa de un servicio, siempre con el botón de WhatsApp (salvo en mantenimiento). */
export default function BloqueoCard({ bloqueo: b, vehiculo: v, onEditar, onCancelar, onEnviar }: Props) {
  const urgente = b.envio === 'reenviar' || b.envio === 'avisar_cancelacion'
  const activo = b.estado !== 'CANCELADO'
  const conductor = conductorDe(b, v)
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3 space-y-2 min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-neutral-900">
            {fechaHoraLegible(b.inicio)} – {horaCorta(b.fin)}
          </p>
          <p className="text-xs text-neutral-500">{v.placa} · {v.tipo}{conductor.nombre ? ` · ${conductor.nombre}` : ''}</p>
        </div>
        <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium', COLOR_ESTADO[b.estado])}>
          {ESTADO_BLOQUEO_LABEL[b.estado]}
        </span>
      </div>
      {b.estado !== 'MANTENIMIENTO' && (
        <div className="text-sm text-neutral-700 space-y-0.5 break-words">
          <p>{b.cliente || 'Sin cliente'} · {b.pasajeros} pax{b.reservaCodigo ? ` · ${b.reservaCodigo}` : ''}</p>
          {(b.recogida || b.destino) && <p className="text-neutral-500">{b.recogida || '—'} → {b.destino || '—'}</p>}
        </div>
      )}
      {b.notas && <p className="text-xs text-neutral-500 whitespace-pre-line line-clamp-3">{b.notas}</p>}
      {b.motivoLiberacion && <p className="text-xs text-red-700">{b.motivoLiberacion}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {b.estado !== 'MANTENIMIENTO' && (activo || b.envio !== 'sin_enviar') && (
          <Button size="sm" onClick={onEnviar} className={cn('min-h-9 text-white', urgente ? 'bg-amber-600 hover:bg-amber-700' : 'bg-green-600 hover:bg-green-700')}>
            <MessageCircle size={14} className="mr-1.5" />{TEXTO_BOTON[b.envio]}
          </Button>
        )}
        {activo && onEditar && (
          <Button size="sm" variant="outline" className="min-h-9" onClick={onEditar}><Pencil size={14} className="mr-1.5" />Editar</Button>
        )}
        {activo && onCancelar && (
          <Button size="sm" variant="outline" className="min-h-9" onClick={onCancelar}><X size={14} className="mr-1.5" />Liberar</Button>
        )}
      </div>
      {b.ultimoEnvio && (
        <p className="text-[11px] text-neutral-400">WhatsApp abierto por {b.ultimoEnvio.usuario} · {fechaHoraLegible(b.ultimoEnvio.fecha)}</p>
      )}
    </div>
  )
}
