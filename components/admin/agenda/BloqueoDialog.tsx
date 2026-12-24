'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  ESTADO_BLOQUEO_LABEL, aHoraColombia, alEscogerConductor, numeroWhatsApp,
  type BloqueoAgenda, type ConductorAgenda, type EstadoBloqueo, type ReservaDelDia, type VehiculoAgenda,
} from '@/lib/agenda'
import { agendaApi, mensajeError } from './api'

/** Qué se está guardando: un horario nuevo, uno existente o una reserva por asignar. */
export type EdicionBloqueo =
  | { tipo: 'nuevo'; fecha: string }
  | { tipo: 'editar'; bloqueo: BloqueoAgenda }
  | { tipo: 'reserva'; reserva: ReservaDelDia; conductor?: ReturnType<typeof alEscogerConductor> }

interface Props {
  edicion: EdicionBloqueo | null
  vehiculos: VehiculoAgenda[]
  conductores: ConductorAgenda[]
  onClose: () => void
  onGuardado: (b: BloqueoAgenda) => void
}

const VACIO = {
  vehiculoId: '', estado: 'POR_CONFIRMAR' as EstadoBloqueo, inicio: '', fin: '', cliente: '', celular: '',
  recogida: '', destino: '', pasajeros: '1', valorServicio: '', comision: '',
  conductorReemplazo: '', celularReemplazo: '', notas: '',
}
type Form = typeof VACIO

function formInicial(e: EdicionBloqueo): Form {
  if (e.tipo === 'nuevo') return { ...VACIO, inicio: `${e.fecha}T08:00`, fin: `${e.fecha}T10:00` }
  const d = e.tipo === 'editar' ? e.bloqueo : e.reserva
  return {
    ...VACIO,
    ...(e.tipo === 'editar' ? {
      vehiculoId: e.bloqueo.vehiculoId, estado: e.bloqueo.estado,
      conductorReemplazo: e.bloqueo.conductorReemplazo, celularReemplazo: e.bloqueo.celularReemplazo,
    } : e.conductor),
    inicio: aHoraColombia(d.inicio), fin: aHoraColombia(d.fin),
    cliente: d.cliente, celular: d.celular, recogida: d.recogida, destino: d.destino,
    pasajeros: String(d.pasajeros), valorServicio: d.valorServicio?.toString() ?? '',
    comision: d.comision?.toString() ?? '', notas: d.notas ?? '',
  }
}

function Campo({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <Label className="text-xs text-neutral-600">{label}</Label>
      {children}
    </div>
  )
}

const SELECT = 'h-10 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40'

export default function BloqueoDialog({ edicion, vehiculos, conductores, onClose, onGuardado }: Props) {
  const [form, setForm] = useState<Form>(VACIO)
  const [libres, setLibres] = useState<VehiculoAgenda[] | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [otro, setOtro] = useState(false)

  useEffect(() => { if (edicion) { setForm(formInicial(edicion)); setOtro(false) } }, [edicion])

  const excluir = edicion?.tipo === 'editar' ? edicion.bloqueo.id : ''
  const mantenimiento = form.estado === 'MANTENIMIENTO'
  const pax = mantenimiento ? 0 : Number(form.pasajeros) || 0

  // Solo se ofrecen vehículos libres en ese horario y con cupo; el servidor lo vuelve a validar al guardar.
  useEffect(() => {
    setLibres(null)
    if (!edicion || !form.inicio || !form.fin || form.fin <= form.inicio) return
    let vigente = true
    const t = setTimeout(() => {
      const q = new URLSearchParams({ inicio: form.inicio, fin: form.fin, pax: String(pax), excluir })
      agendaApi<VehiculoAgenda[]>(`/disponibilidad?${q}`)
        .then((v) => { if (vigente) setLibres(v) })
        .catch((e) => { if (vigente) toast.error(mensajeError(e)) })
    }, 250)
    return () => { vigente = false; clearTimeout(t) }
  }, [edicion, form.inicio, form.fin, pax, excluir])

  const elegido = vehiculos.find((v) => v.id === form.vehiculoId)
  const noDisponible = !!libres && !!elegido && !libres.some((v) => v.id === elegido.id)
  const opciones = useMemo(
    () => (noDisponible && elegido ? [elegido, ...(libres ?? [])] : libres ?? (elegido ? [elegido] : [])),
    [libres, noDisponible, elegido],
  )

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const escogido = conductores.find((c) =>
    c.nombre === form.conductorReemplazo && numeroWhatsApp(c.celular) === numeroWhatsApp(form.celularReemplazo))
  const suCarro = escogido && vehiculos.find((v) => v.activo && v.placa === escogido.placa && v.id !== form.vehiculoId)
  const aMano = otro || (!escogido && !!(form.conductorReemplazo || form.celularReemplazo))
  const cambiarConductor = (valor: string) => {
    setOtro(valor === 'otro')
    const c = conductores.find((x) => x.id === valor)
    setForm((f) => ({ ...f, ...(c ? alEscogerConductor(c, vehiculos, f.vehiculoId) : { conductorReemplazo: '', celularReemplazo: '' }) }))
  }

  // Al mover el inicio se mueve también el final, para conservar la duración.
  const cambiarInicio = (inicio: string) => setForm((f) => {
    const dur = new Date(f.fin).getTime() - new Date(f.inicio).getTime()
    if (!inicio || !(dur > 0)) return { ...f, inicio }
    return { ...f, inicio, fin: aHoraColombia(new Date(new Date(`${inicio}:00-05:00`).getTime() + dur)) }
  })

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!edicion) return
    setGuardando(true)
    try {
      const body = { ...form, pasajeros: pax }
      const b = edicion.tipo === 'editar'
        ? await agendaApi<BloqueoAgenda>(`/bloqueos/${edicion.bloqueo.id}`, 'PATCH', body)
        : await agendaApi<BloqueoAgenda>('/bloqueos', 'POST',
          edicion.tipo === 'reserva' ? { ...body, reservaId: edicion.reserva.id } : body)
      toast.success(`Guardado en ${b.placa}`)
      onGuardado(b)
    } catch (err) {
      toast.error(mensajeError(err))
    } finally {
      setGuardando(false)
    }
  }

  const deReserva = edicion?.tipo === 'reserva' || (edicion?.tipo === 'editar' && !!edicion.bloqueo.reservaCodigo)
  const estados = (Object.keys(ESTADO_BLOQUEO_LABEL) as EstadoBloqueo[])
    .filter((s) => s !== 'CANCELADO' && !(deReserva && s === 'MANTENIMIENTO'))
  const titulo = edicion?.tipo === 'reserva' ? `Asignar reserva ${edicion.reserva.codigo}`
    : edicion?.tipo === 'editar' ? `Editar horario · ${edicion.bloqueo.placa}` : 'Ocupar vehículo'

  return (
    <Dialog open={!!edicion} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader><DialogTitle className="text-base font-semibold">{titulo}</DialogTitle></DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          {edicion?.tipo === 'reserva' && edicion.reserva.horaPendiente && (
            <p className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900">
              Esta reserva no tiene una hora válida. Revisa la hora de inicio antes de guardar.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo label="Inicio (hora de Colombia)">
              <Input type="datetime-local" required value={form.inicio} onChange={(e) => cambiarInicio(e.target.value)} />
            </Campo>
            <Campo label="Fin estimado">
              <Input type="datetime-local" required min={form.inicio} value={form.fin} onChange={set('fin')} />
            </Campo>
            <Campo label="Estado">
              <select aria-label="Estado" className={SELECT} value={form.estado} onChange={set('estado')}>
                {estados.map((s) => <option key={s} value={s}>{ESTADO_BLOQUEO_LABEL[s]}</option>)}
              </select>
            </Campo>
            {!mantenimiento && (
              <Campo label="Pasajeros">
                <Input type="number" min={1} required value={form.pasajeros} onChange={set('pasajeros')} />
              </Campo>
            )}
            <Campo label="Vehículo (solo libres y con cupo)" className="sm:col-span-2">
              <select aria-label="Vehículo" className={SELECT} required value={form.vehiculoId} onChange={set('vehiculoId')}>
                <option value="">{libres ? (libres.length ? 'Escoge un vehículo' : 'No hay vehículos libres con ese cupo') : 'Buscando vehículos…'}</option>
                {opciones.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.placa} · {v.tipo} · {v.capacidad} pax{v.conductorHabitual ? ` · ${v.conductorHabitual}` : ''}
                  </option>
                ))}
              </select>
              {noDisponible && elegido && (
                <p className="text-xs text-red-600">{elegido.placa} no está libre en ese horario o no tiene cupo.</p>
              )}
            </Campo>
            {!mantenimiento && (
              <Campo label="Conductor" className="sm:col-span-2">
                <select aria-label="Conductor" className={SELECT} value={aMano ? 'otro' : escogido?.id ?? ''} onChange={(e) => cambiarConductor(e.target.value)}>
                  <option value="">{elegido ? `Habitual: ${elegido.conductorHabitual || 'sin definir'}` : 'El habitual del vehículo'}</option>
                  {conductores.map((c) => <option key={c.id} value={c.id}>{c.nombre} · {c.placa}</option>)}
                  <option value="otro">Otro (escribir)</option>
                </select>
                {escogido && suCarro && elegido && (
                  <p className="text-xs text-amber-800">
                    Va a conducir {elegido.placa}. Su carro es {suCarro.placa}.{' '}
                    <button type="button" className="underline font-medium" onClick={() => setForm((f) => ({ ...f, ...alEscogerConductor(escogido, vehiculos) }))}>
                      Usar su carro
                    </button>
                  </p>
                )}
              </Campo>
            )}
            {!mantenimiento && aMano && (
              <>
                <Campo label="Nombre del conductor"><Input required value={form.conductorReemplazo} onChange={set('conductorReemplazo')} /></Campo>
                <Campo label="Celular del conductor"><Input inputMode="tel" value={form.celularReemplazo} onChange={set('celularReemplazo')} /></Campo>
              </>
            )}
          </div>

          {!mantenimiento && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo label="Cliente"><Input value={form.cliente} onChange={set('cliente')} /></Campo>
              <Campo label="Celular del cliente"><Input inputMode="tel" value={form.celular} onChange={set('celular')} /></Campo>
              <Campo label="Recogida"><Input value={form.recogida} onChange={set('recogida')} /></Campo>
              <Campo label="Destino"><Input value={form.destino} onChange={set('destino')} /></Campo>
              <Campo label="Valor del servicio (COP)"><Input type="number" min={0} value={form.valorServicio} onChange={set('valorServicio')} /></Campo>
              <Campo label="Comisión (COP)"><Input type="number" min={0} value={form.comision} onChange={set('comision')} /></Campo>
            </div>
          )}
          <Campo label="Notas"><Textarea rows={2} value={form.notas} onChange={set('notas')} /></Campo>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cerrar</Button>
            <Button type="submit" disabled={guardando || noDisponible}>{guardando ? 'Guardando…' : 'Guardar'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
