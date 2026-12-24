'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { AdminPage, AdminPageHeader, AdminTab, AdminTabs } from '@/components/admin/responsive'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import BloqueoCard from '@/components/admin/agenda/BloqueoCard'
import BloqueoDialog, { type EdicionBloqueo } from '@/components/admin/agenda/BloqueoDialog'
import EnvioDialog from '@/components/admin/agenda/EnvioDialog'
import VehiculoDialog from '@/components/admin/agenda/VehiculoDialog'
import { COLOR_ESTADO, ESTADO_RESERVA, agendaApi, horaCorta, mensajeError, type DatosAgenda } from '@/components/admin/agenda/api'
import { aHoraColombia, alEscogerConductor, fechaHoraLegible, type BloqueoAgenda, type ReservaDelDia, type VehiculoAgenda } from '@/lib/agenda'
import { cn } from '@/lib/utils'

type Vista = 'agenda' | 'reservas' | 'vehiculos'

const hoy = () => aHoraColombia(new Date()).slice(0, 10)
const sumarDias = (f: string, n: number) => {
  const d = new Date(`${f}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const diaCorto = (f: string) =>
  new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${f}T12:00:00Z`))
const inicioDia = (f: string) => new Date(`${f}T00:00:00-05:00`).getTime()
const DIA = 24 * 3600_000

export default function AgendaPage() {
  const [vista, setVista] = useState<Vista>('agenda')
  const [fecha, setFecha] = useState(hoy)
  const [dias, setDias] = useState<1 | 7>(1)
  const [placa, setPlaca] = useState('')
  const [cancelados, setCancelados] = useState(false)
  const [todosLosCarros, setTodosLosCarros] = useState(false)
  const [datos, setDatos] = useState<DatosAgenda | null>(null)
  const [error, setError] = useState('')
  const [edicion, setEdicion] = useState<EdicionBloqueo | null>(null)
  const [envio, setEnvio] = useState<{ bloqueo: BloqueoAgenda; vehiculo: VehiculoAgenda } | null>(null)
  const [ficha, setFicha] = useState<VehiculoAgenda | 'nuevo' | null>(null)
  const [liberar, setLiberar] = useState<BloqueoAgenda | null>(null)
  const pedido = useRef(0)

  const cargar = useCallback(async () => {
    const n = ++pedido.current
    try {
      const q = new URLSearchParams({ desde: fecha, hasta: sumarDias(fecha, dias - 1) })
      const d = await agendaApi<DatosAgenda>(`?${q}`)
      if (n === pedido.current) { setDatos(d); setError('') }
    } catch (e) {
      if (n === pedido.current) setError(mensajeError(e))
    }
  }, [fecha, dias])

  useEffect(() => { setDatos(null); cargar() }, [cargar])
  // Otra persona puede estar asignando al mismo tiempo: se refresca al volver a la pestaña.
  useEffect(() => {
    window.addEventListener('focus', cargar)
    return () => window.removeEventListener('focus', cargar)
  }, [cargar])

  const vehiculos = datos?.vehiculos ?? []
  const hayActivos = vehiculos.some((v) => v.activo)
  const porId = new Map(vehiculos.map((v) => [v.id, v]))
  const delFiltro = (datos?.bloqueos ?? []).filter((b) => !placa || b.placa === placa)
  const activos = delFiltro.filter((b) => b.estado !== 'CANCELADO')
  const porAvisar = delFiltro.filter((b) => b.envio === 'avisar_cancelacion' || b.envio === 'reenviar')
  const lista = [
    ...activos,
    ...delFiltro.filter((b) => b.estado === 'CANCELADO' && (cancelados || b.envio === 'avisar_cancelacion')),
  ].sort((a, b) => a.inicio.localeCompare(b.inicio))
  // Los afiliados son muchos: sin pedirlos todos, solo salen los que tienen servicio en estas fechas.
  const filas = vehiculos.filter((v) => (placa
    ? v.placa === placa
    : (v.activo && (todosLosCarros || v.vinculacion === 'PROPIO')) || activos.some((b) => b.vehiculoId === v.id)))
  const fechas = Array.from({ length: dias }, (_, i) => sumarDias(fecha, i))

  const asignar = (r: ReservaDelDia) => {
    const c = datos?.conductores.find((x) => x.id === r.conductor?.id)
    setEdicion({ tipo: 'reserva', reserva: r, conductor: c && alEscogerConductor(c, vehiculos) })
  }
  const guardado = (b: BloqueoAgenda) => { setEdicion(null); cargar(); abrirEnvioSiCambio(b) }
  const abrirEnvioSiCambio = (b: BloqueoAgenda) => {
    const v = porId.get(b.vehiculoId)
    if (v && (b.envio === 'reenviar' || b.envio === 'avisar_cancelacion')) setEnvio({ bloqueo: b, vehiculo: v })
  }

  const confirmarLiberar = async () => {
    if (!liberar) return
    try {
      const b = await agendaApi<BloqueoAgenda>(`/bloqueos/${liberar.id}`, 'PATCH', { estado: 'CANCELADO' })
      toast.success('Horario liberado')
      abrirEnvioSiCambio(b)
      cargar()
    } catch (e) {
      toast.error(mensajeError(e))
    } finally {
      setLiberar(null)
    }
  }

  return (
    <AdminPage>
      <AdminPageHeader
        title="Agenda de vehículos"
        subtitle="Horarios por placa, en hora de Colombia"
        actions={
          <>
            <Button variant="outline" onClick={() => setFicha('nuevo')}><Plus size={15} className="mr-1" />Vehículo</Button>
            <Button onClick={() => setEdicion({ tipo: 'nuevo', fecha })} disabled={!hayActivos}>
              <Plus size={15} className="mr-1" />Ocupar vehículo
            </Button>
          </>
        }
      />
      <AdminTabs>
        <AdminTab active={vista === 'agenda'} onClick={() => setVista('agenda')}>Agenda</AdminTab>
        <AdminTab active={vista === 'reservas'} onClick={() => setVista('reservas')}>
          Reservas{datos ? ` (${datos.reservas.length})` : ''}
        </AdminTab>
        <AdminTab active={vista === 'vehiculos'} onClick={() => setVista('vehiculos')}>Vehículos</AdminTab>
      </AdminTabs>

      {vista !== 'vehiculos' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Anterior" onClick={() => setFecha(sumarDias(fecha, -dias))}><ChevronLeft size={16} /></Button>
          <Input type="date" aria-label="Fecha" className="w-40" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
          <Button variant="outline" size="icon" aria-label="Siguiente" onClick={() => setFecha(sumarDias(fecha, dias))}><ChevronRight size={16} /></Button>
          <Button variant="outline" onClick={() => setFecha(hoy())}>Hoy</Button>
          <div className="flex rounded-md border border-neutral-200 overflow-hidden">
            {([1, 7] as const).map((d) => (
              <button key={d} onClick={() => setDias(d)} aria-pressed={dias === d}
                className={cn('px-3 h-9 text-sm', dias === d ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-600')}>
                {d === 1 ? 'Día' : '7 días'}
              </button>
            ))}
          </div>
          {vista === 'agenda' && (
            <>
              <select aria-label="Filtrar por placa" value={placa} onChange={(e) => setPlaca(e.target.value)}
                className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
                <option value="">Todas las placas</option>
                {vehiculos.map((v) => <option key={v.id} value={v.placa}>{v.placa}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-sm text-neutral-600">
                <input type="checkbox" checked={cancelados} onChange={(e) => setCancelados(e.target.checked)} />Ver cancelados
              </label>
              <label className="hidden lg:flex items-center gap-1.5 text-sm text-neutral-600">
                <input type="checkbox" checked={todosLosCarros} onChange={(e) => setTodosLosCarros(e.target.checked)} />Ver todos los carros
              </label>
            </>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 flex items-center justify-between gap-3">
          {error}<Button size="sm" variant="outline" onClick={cargar}>Reintentar</Button>
        </div>
      )}
      {!datos && !error && <Skeleton className="h-64 w-full" />}

      {datos && !hayActivos && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
          Para asignar servicios, primero registra un vehículo con su placa, capacidad y conductor.
          <Button onClick={() => setFicha('nuevo')}><Plus size={15} className="mr-1" />Registrar vehículo</Button>
        </div>
      )}

      {datos && vista === 'agenda' && (
        <>
          {porAvisar.length > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {porAvisar.length === 1 ? 'Un servicio cambió' : `${porAvisar.length} servicios cambiaron`} después de enviarse al conductor. Vuelve a avisarle.
            </p>
          )}
          {filas.length > 0 && (
            <div className="hidden lg:block rounded-lg border border-neutral-200 bg-white overflow-hidden">
              <div className="flex border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-500">
                <div className="w-44 shrink-0 px-3 py-2">Vehículo</div>
                <div className="flex flex-1">
                  {dias === 1
                    ? Array.from({ length: 12 }, (_, i) => <div key={i} className="flex-1 border-l border-neutral-200 px-1 py-2">{i * 2}:00</div>)
                    : fechas.map((f) => <div key={f} className="flex-1 border-l border-neutral-200 px-1 py-2">{diaCorto(f)}</div>)}
                </div>
              </div>
              {filas.map((v) => {
                const suyos = activos.filter((b) => b.vehiculoId === v.id)
                return (
                  <div key={v.id} className="flex border-b last:border-b-0 border-neutral-100">
                    <button onClick={() => setFicha(v)} className="w-44 shrink-0 px-3 py-2 text-left hover:bg-neutral-50">
                      <span className="block text-sm font-semibold text-neutral-900">{v.placa}</span>
                      <span className="block text-xs text-neutral-500 truncate">{v.tipo} · {v.capacidad} pax</span>
                    </button>
                    {dias === 1 ? (
                      <div className="relative flex-1 min-h-14 bg-[linear-gradient(to_right,#e5e5e5_1px,transparent_1px)] bg-[length:calc(100%/12)_100%]">
                        {suyos.map((b) => {
                          const base = inicioDia(fecha)
                          const ini = Math.max(0, new Date(b.inicio).getTime() - base)
                          const fin = Math.min(DIA, new Date(b.fin).getTime() - base)
                          return (
                            <button key={b.id} onClick={() => setEdicion({ tipo: 'editar', bloqueo: b })}
                              title={`${fechaHoraLegible(b.inicio)} – ${horaCorta(b.fin)} · ${b.cliente || 'Mantenimiento'}`}
                              style={{ left: `${(ini / DIA) * 100}%`, width: `${((fin - ini) / DIA) * 100}%` }}
                              className={cn('absolute inset-y-1.5 rounded border px-1.5 text-left text-xs overflow-hidden', COLOR_ESTADO[b.estado])}>
                              <span className="block font-medium truncate">{horaCorta(b.inicio)}</span>
                              <span className="block truncate">{b.estado === 'MANTENIMIENTO' ? 'Mantenimiento' : b.cliente || b.destino}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : fechas.map((f) => (
                      <div key={f} className="flex-1 min-w-0 min-h-14 border-l border-neutral-100 p-1 space-y-1">
                        {suyos.filter((b) => new Date(b.inicio).getTime() < inicioDia(f) + DIA && new Date(b.fin).getTime() > inicioDia(f)).map((b) => (
                          <button key={b.id} onClick={() => setEdicion({ tipo: 'editar', bloqueo: b })}
                            className={cn('block w-full rounded border px-1 py-0.5 text-left text-[11px] truncate', COLOR_ESTADO[b.estado])}>
                            {horaCorta(b.inicio)} {b.estado === 'MANTENIMIENTO' ? 'Mantenimiento' : b.cliente}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
          )}
          {vehiculos.length > 0 && (lista.length
            ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {lista.map((b) => {
                  const v = porId.get(b.vehiculoId)
                  return v && (
                    <BloqueoCard key={b.id} bloqueo={b} vehiculo={v}
                      onEditar={() => setEdicion({ tipo: 'editar', bloqueo: b })}
                      onCancelar={() => setLiberar(b)}
                      onEnviar={() => setEnvio({ bloqueo: b, vehiculo: v })} />
                  )
                })}
              </div>
            )
            : <p className="text-sm text-neutral-500">No hay horarios ocupados en estas fechas.</p>)}
        </>
      )}

      {datos && vista === 'reservas' && (datos.reservas.length
        ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {datos.reservas.map((r) => (
              <div key={r.id} className="rounded-lg border border-neutral-200 bg-white p-3 space-y-2 min-w-0">
                <div className="flex justify-between gap-2">
                  <p className="text-sm font-semibold text-neutral-900">{fechaHoraLegible(r.inicio)}</p>
                  <span className="text-xs text-neutral-500 shrink-0">{r.codigo}</span>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <span className={cn('rounded px-1.5 py-0.5', ESTADO_RESERVA[r.estado].color)}>{ESTADO_RESERVA[r.estado].texto}</span>
                  <span className={cn('rounded px-1.5 py-0.5', r.asignada ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-600')}>
                    {r.asignada ? r.asignada.placa : 'Sin vehículo'}
                  </span>
                </div>
                <div className="text-sm text-neutral-700 break-words">
                  <p>{r.servicio}</p>
                  <p>{r.cliente} · {r.pasajeros} pax</p>
                  <p className="text-neutral-500">{r.recogida || '—'} → {r.destino || '—'}</p>
                </div>
                {r.alerta && <p className="text-xs text-red-700">{r.alerta}</p>}
                {r.horaPendiente && <p className="text-xs text-amber-700">Hora por confirmar</p>}
                {!r.asignada && r.conductor && <p className="text-xs text-neutral-600">Conductor en la reserva: {r.conductor.texto}</p>}
                {r.asignada
                  ? (
                    <Button size="sm" variant="outline" className="min-h-9" onClick={() => {
                      const b = datos.bloqueos.find((x) => x.id === r.asignada?.bloqueoId)
                      if (b) setEdicion({ tipo: 'editar', bloqueo: b })
                      else toast.info('Su horario quedó en otra fecha de la agenda')
                    }}>
                      Ver horario
                    </Button>
                  )
                  : (
                    <Button size="sm" className="min-h-9" onClick={() => hayActivos ? asignar(r) : setFicha('nuevo')}>
                      {hayActivos ? 'Asignar vehículo' : 'Registrar vehículo'}
                    </Button>
                  )}
              </div>
            ))}
          </div>
        )
        : <p className="text-sm text-neutral-500">No hay reservas en estas fechas.</p>)}

      {datos && vista === 'vehiculos' && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {vehiculos.map((v) => (
            <button key={v.id} onClick={() => setFicha(v)}
              className={cn('rounded-lg border border-neutral-200 bg-white p-3 text-left hover:border-amber-400', !v.activo && 'opacity-60')}>
              <p className="text-sm font-semibold text-neutral-900">{v.placa}{!v.activo && ' · Inactivo'}</p>
              <p className="text-sm text-neutral-600">{v.tipo} · {v.capacidad} pax · {v.vinculacion === 'PROPIO' ? 'Propio' : 'Afiliado'}</p>
              <p className="text-sm text-neutral-500">{v.conductorHabitual || 'Sin conductor habitual'}{v.celularConductor && ` · ${v.celularConductor}`}</p>
            </button>
          ))}
        </div>
      )}

      <BloqueoDialog edicion={edicion} vehiculos={vehiculos} conductores={datos?.conductores ?? []} onClose={() => setEdicion(null)} onGuardado={guardado} />
      <VehiculoDialog vehiculo={ficha} onClose={() => setFicha(null)} onGuardado={() => { setFicha(null); cargar() }}
        onEnviar={(bloqueo, vehiculo) => { setFicha(null); setEnvio({ bloqueo, vehiculo }) }} />
      <EnvioDialog envio={envio} onClose={() => setEnvio(null)} onRegistrado={cargar} />
      <AlertDialog open={!!liberar} onOpenChange={(o: boolean) => !o && setLiberar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Liberar este horario?</AlertDialogTitle>
            <AlertDialogDescription>
              {liberar && `${liberar.placa} quedará libre el ${fechaHoraLegible(liberar.inicio)}.`}
              {liberar?.reservaCodigo && ' La reserva no se cancela: queda otra vez sin vehículo.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Volver</AlertDialogCancel>
            <AlertDialogAction onClick={confirmarLiberar}>Liberar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminPage>
  )
}
