'use client'

import { useEffect, useState } from 'react'
import { MessageCircle, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { conductorDe, linkWhatsApp, mensajeConductor, numeroWhatsApp, type BloqueoAgenda, type VehiculoAgenda } from '@/lib/agenda'
import { agendaApi, mensajeError } from './api'

interface Props {
  envio: { bloqueo: BloqueoAgenda; vehiculo: VehiculoAgenda } | null
  onClose: () => void
  onRegistrado: () => void
}

/** Vista previa editable del mensaje al conductor. Lo que se edite aquí no cambia la agenda. */
export default function EnvioDialog({ envio, onClose, onRegistrado }: Props) {
  const [texto, setTexto] = useState('')
  useEffect(() => { if (envio) setTexto(mensajeConductor(envio.bloqueo, envio.vehiculo)) }, [envio])

  const conductor = envio ? conductorDe(envio.bloqueo, envio.vehiculo) : { nombre: '', celular: '' }
  const numero = numeroWhatsApp(conductor.celular)

  const abrir = (medio: 'conductor' | 'grupo') => {
    if (!envio) return
    // Se abre primero: si se espera la respuesta del servidor, el navegador bloquea la ventana.
    window.open(linkWhatsApp(texto, medio === 'conductor' ? conductor.celular : ''), '_blank', 'noopener,noreferrer')
    agendaApi(`/bloqueos/${envio.bloqueo.id}/envios`, 'POST', { version: envio.bloqueo.version, medio })
      .then(onRegistrado)
      .catch((e) => toast.error(`WhatsApp se abrió, pero no quedó registrado: ${mensajeError(e)}`))
    onClose()
  }

  return (
    <Dialog open={!!envio} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[92dvh] overflow-y-auto">
        <DialogHeader><DialogTitle className="text-base font-semibold">Mensaje para el conductor</DialogTitle></DialogHeader>
        {envio && (
          <div className="space-y-3">
            <p className="text-sm text-neutral-600">
              {conductor.nombre || 'Sin conductor'}{conductor.celular ? ` · ${conductor.celular}` : ''}
            </p>
            {!numero && (
              <p className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900">
                No hay un celular válido para este conductor. Agrégalo en el vehículo o en el reemplazo, o envíalo al grupo.
              </p>
            )}
            <Textarea aria-label="Mensaje" rows={14} value={texto} onChange={(e) => setTexto(e.target.value)} className="text-sm bg-[#F0FBE8]" />
            <p className="text-xs text-neutral-500">
              Los cambios aquí solo afectan el mensaje, no la agenda. El envío se hace desde WhatsApp: la plataforma
              registra que se abrió, no que se envió o se leyó.
            </p>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => abrir('grupo')} disabled={!texto.trim()}>
            <Users size={15} className="mr-1.5" />Grupo VH {envio?.vehiculo.placa}
          </Button>
          <Button type="button" onClick={() => abrir('conductor')} disabled={!numero || !texto.trim()} className="bg-green-600 hover:bg-green-700 text-white">
            <MessageCircle size={15} className="mr-1.5" />Abrir WhatsApp
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
