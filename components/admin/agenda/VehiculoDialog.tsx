'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { BloqueoAgenda, VehiculoAgenda } from '@/lib/agenda'
import { agendaApi, mensajeError } from './api'
import BloqueoCard from './BloqueoCard'

interface Props {
  /** `null` = cerrado · 'nuevo' = crear · vehículo = su ficha. */
  vehiculo: VehiculoAgenda | 'nuevo' | null
  onClose: () => void
  onGuardado: () => void
  onEnviar: (b: BloqueoAgenda, v: VehiculoAgenda) => void
}

const VACIO = {
  placa: '', tipo: '', capacidad: '4', conductorHabitual: '', celularConductor: '',
  vinculacion: 'PROPIO', notas: '', activo: true,
}

/** Ficha del vehículo: sus datos y sus próximos servicios. */
export default function VehiculoDialog({ vehiculo, onClose, onGuardado, onEnviar }: Props) {
  const [form, setForm] = useState(VACIO)
  const [proximos, setProximos] = useState<BloqueoAgenda[] | null>(null)
  const [guardando, setGuardando] = useState(false)
  const actual = vehiculo && vehiculo !== 'nuevo' ? vehiculo : null

  useEffect(() => {
    setProximos(null)
    if (!vehiculo) return
    if (vehiculo === 'nuevo') { setForm(VACIO); return }
    setForm({ ...vehiculo, capacidad: String(vehiculo.capacidad), notas: vehiculo.notas ?? '' })
    let vigente = true
    agendaApi<{ proximos: BloqueoAgenda[] }>(`/vehiculos/${vehiculo.id}`)
      .then((d) => { if (vigente) setProximos(d.proximos) })
      .catch((e) => { if (vigente) { setProximos([]); toast.error(mensajeError(e)) } })
    return () => { vigente = false }
  }, [vehiculo])

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault()
    setGuardando(true)
    try {
      const { placa, tipo, capacidad, conductorHabitual, celularConductor, vinculacion, notas, activo } = form
      const body = { placa, tipo, capacidad: Number(capacidad), conductorHabitual, celularConductor, vinculacion, notas, activo }
      await agendaApi(actual ? `/vehiculos/${actual.id}` : '/vehiculos', actual ? 'PATCH' : 'POST', body)
      toast.success('Vehículo guardado')
      onGuardado()
    } catch (err) {
      toast.error(mensajeError(err))
    } finally {
      setGuardando(false)
    }
  }

  const campo = (k: 'placa' | 'tipo' | 'capacidad' | 'conductorHabitual' | 'celularConductor', label: string, props = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`veh-${k}`} className="text-xs text-neutral-600">{label}</Label>
      <Input id={`veh-${k}`} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} {...props} />
    </div>
  )

  return (
    <Dialog open={!!vehiculo} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">{actual ? `Vehículo ${actual.placa}` : 'Nuevo vehículo'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {campo('placa', 'Placa', { required: true, maxLength: 8, className: 'uppercase' })}
            {campo('tipo', 'Tipo de vehículo', { required: true, placeholder: 'Van, automóvil, camioneta…' })}
            {campo('capacidad', 'Capacidad (pasajeros)', { required: true, type: 'number', min: 1, max: 100 })}
            <div className="space-y-1.5">
              <Label htmlFor="veh-vinculacion" className="text-xs text-neutral-600">Vinculación</Label>
              <select
                id="veh-vinculacion" value={form.vinculacion}
                onChange={(e) => setForm((f) => ({ ...f, vinculacion: e.target.value }))}
                className="h-10 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm"
              >
                <option value="PROPIO">Propio</option>
                <option value="AFILIADO">Afiliado</option>
              </select>
            </div>
            {campo('conductorHabitual', 'Conductor habitual')}
            {campo('celularConductor', 'Celular del conductor', { inputMode: 'tel' })}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="veh-notas" className="text-xs text-neutral-600">Notas</Label>
            <Textarea id="veh-notas" rows={2} value={form.notas} onChange={(e) => setForm((f) => ({ ...f, notas: e.target.value }))} />
          </div>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            <Switch checked={form.activo} onCheckedChange={(activo: boolean) => setForm((f) => ({ ...f, activo }))} />
            Activo
          </label>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cerrar</Button>
            <Button type="submit" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</Button>
          </DialogFooter>
        </form>
        {actual && (
          <div className="border-t border-neutral-200 pt-3 space-y-2">
            <h3 className="text-sm font-semibold text-neutral-900">Próximos servicios</h3>
            {!proximos && <p className="text-sm text-neutral-400">Cargando…</p>}
            {proximos?.length === 0 && <p className="text-sm text-neutral-500">No tiene servicios próximos.</p>}
            {proximos?.map((b) => <BloqueoCard key={b.id} bloqueo={b} vehiculo={actual} onEnviar={() => onEnviar(b, actual)} />)}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
