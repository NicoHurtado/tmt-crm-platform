'use client'

import { useState, useEffect, useMemo } from 'react'
import NextLink from 'next/link'
import { Plus, Trash2, Copy, Check, Settings, X, Search, Link, QrCode, ImageIcon, Pencil, Building2, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog'
import ConfiguracionPrecios from '@/components/admin/ConfiguracionPrecios'
import ImageUploader from '@/components/admin/ImageUploader'
import AliadoQRModal from '@/components/admin/AliadoQRModal'
import AliadoWhatsAppModal from '@/components/admin/AliadoWhatsAppModal'

interface Aliado {
  id: string
  nombre: string
  tipo: 'HOTEL' | 'AIRBNB' | 'AGENCIA'
  codigo: string
  email: string
  contacto: string
  imagen?: string | null
  activo: boolean
  soloPagoTarjeta?: boolean
  soloPagoEfectivo?: boolean
  corporativoActivo?: boolean
  _count?: { reservas: number; eventosCorporativos?: number }
}

const EMPTY_FORM = {
  nombre: '',
  tipo: 'HOTEL' as 'HOTEL' | 'AIRBNB' | 'AGENCIA',
  email: '',
  contacto: '',
  imagen: '',
  activo: true,
  soloPagoTarjeta: false,
  soloPagoEfectivo: false,
}

const TIPO_BADGE: Record<string, string> = {
  HOTEL: 'bg-blue-50 text-blue-700 border-blue-200',
  AIRBNB: 'bg-purple-50 text-purple-700 border-purple-200',
  AGENCIA: 'bg-green-50 text-green-700 border-green-200',
}

type TipoTab = 'ALL' | 'HOTEL' | 'AIRBNB' | 'AGENCIA'
type ActivoFilter = 'ALL' | 'activo' | 'inactivo'

export default function AliadosPage() {
  const [aliados, setAliados] = useState<Aliado[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [configDialogOpen, setConfigDialogOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Aliado | null>(null)
  const [editingAliado, setEditingAliado] = useState<Aliado | null>(null)
  const [configuringAliadoId, setConfiguringAliadoId] = useState<string | null>(null)
  const [formData, setFormData] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [copiedCodigo, setCopiedCodigo] = useState<string | null>(null)
  const [generatingLinkId, setGeneratingLinkId] = useState<string | null>(null)
  const [generatedLink, setGeneratedLink] = useState<string | null>(null)
  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [tipoTab, setTipoTab] = useState<TipoTab>('ALL')
  const [activoFilter, setActivoFilter] = useState<ActivoFilter>('ALL')
  const [qrAliado, setQrAliado] = useState<Aliado | null>(null)
  const [whatsappAliado, setWhatsappAliado] = useState<Aliado | null>(null)

  const filtered = useMemo(() => {
    return aliados.filter((a) => {
      if (tipoTab !== 'ALL' && a.tipo !== tipoTab) return false
      if (activoFilter === 'activo' && !a.activo) return false
      if (activoFilter === 'inactivo' && a.activo) return false
      if (searchTerm) {
        const q = searchTerm.toLowerCase()
        return (
          a.nombre.toLowerCase().includes(q) ||
          a.codigo.toLowerCase().includes(q) ||
          a.email.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [aliados, tipoTab, activoFilter, searchTerm])

  useEffect(() => {
    fetchAliados()
  }, [])

  const fetchAliados = async () => {
    try {
      const res = await fetch('/api/aliados')
      const data = await res.json()
      setAliados(data.data || [])
    } catch (error) {
      console.error('Error fetching aliados:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const url = editingAliado ? `/api/aliados/${editingAliado.id}` : '/api/aliados'
      const method = editingAliado ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })
      if (res.ok) {
        await fetchAliados()
        closeDialog()
      }
    } catch (error) {
      console.error('Error saving aliado:', error)
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActivo = async (aliado: Aliado) => {
    try {
      const res = await fetch(`/api/aliados/${aliado.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activo: !aliado.activo }),
      })
      if (res.ok) await fetchAliados()
    } catch (error) {
      console.error('Error toggling aliado status:', error)
    }
  }

  const handleToggleCorporativo = async (aliado: Aliado) => {
    // Optimista: el interruptor responde al instante y se revierte si falla.
    setAliados((prev) => prev.map((a) => (a.id === aliado.id ? { ...a, corporativoActivo: !a.corporativoActivo } : a)))
    try {
      const res = await fetch(`/api/aliados/${aliado.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ corporativoActivo: !aliado.corporativoActivo }),
      })
      if (!res.ok) throw new Error()
    } catch {
      setAliados((prev) => prev.map((a) => (a.id === aliado.id ? { ...a, corporativoActivo: aliado.corporativoActivo } : a)))
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      const res = await fetch(`/api/aliados/${deleteTarget.id}`, { method: 'DELETE' })
      if (res.ok) await fetchAliados()
    } catch (error) {
      console.error('Error deleting aliado:', error)
    } finally {
      setDeleteTarget(null)
    }
  }

  const openEdit = (aliado: Aliado) => {
    setEditingAliado(aliado)
    setFormData({
      nombre: aliado.nombre,
      tipo: aliado.tipo,
      email: aliado.email,
      contacto: aliado.contacto,
      imagen: aliado.imagen || '',
      activo: aliado.activo,
      soloPagoTarjeta: !!aliado.soloPagoTarjeta,
      soloPagoEfectivo: !!aliado.soloPagoEfectivo,
    })
    setDialogOpen(true)
  }

  const openCreate = () => {
    setEditingAliado(null)
    setFormData(EMPTY_FORM)
    setDialogOpen(true)
  }

  const closeDialog = () => {
    setDialogOpen(false)
    setEditingAliado(null)
    setFormData(EMPTY_FORM)
  }

  const copyCode = (codigo: string) => {
    navigator.clipboard.writeText(codigo)
    setCopiedCodigo(codigo)
    setTimeout(() => setCopiedCodigo(null), 2000)
  }

  const copyLink = (codigo: string) => {
    navigator.clipboard.writeText(`${window.location.origin}/reservas/${codigo}`)
    setCopiedCodigo(`LINK-${codigo}`)
    setTimeout(() => setCopiedCodigo(null), 2000)
  }

  const handleGenerarLink = async (aliadoId: string) => {
    setGeneratingLinkId(aliadoId)
    try {
      const res = await fetch(`/api/aliados/${aliadoId}/generar-link`, { method: 'POST' })
      const data = await res.json()
      if (res.ok) {
        const url = data.linkUrl || `${window.location.origin}/a/${data.linkToken}`
        setGeneratedLink(url)
        setLinkDialogOpen(true)
      }
    } catch (error) {
      console.error('Error generating link:', error)
    } finally {
      setGeneratingLinkId(null)
    }
  }

  const handleCopyGeneratedLink = () => {
    if (!generatedLink) return
    navigator.clipboard.writeText(generatedLink)
    setCopiedLink(true)
    setTimeout(() => setCopiedLink(false), 2000)
  }

  const TABS: { value: TipoTab; label: string }[] = [
    { value: 'ALL', label: 'Todos' },
    { value: 'HOTEL', label: 'Hotel' },
    { value: 'AGENCIA', label: 'Agencia' },
    { value: 'AIRBNB', label: 'Airbnb' },
  ]

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-6 w-full min-w-0">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-neutral-900">Aliados</h1>
          <p className="text-sm text-neutral-500 mt-0.5">Hoteles, agencias y Airbnbs</p>
        </div>
        <Button className="gap-1.5 text-sm h-11 sm:h-9 w-full sm:w-auto" onClick={openCreate}>
          <Plus size={14} />
          Nuevo aliado
        </Button>
      </div>

      {/* Tabs + filters row */}
      {/* Pestañas y filtros van en una fila desde lg; en móvil se apilan porque juntos
          miden más del doble del ancho de un teléfono. La línea inferior pasa a las
          pestañas cuando están apiladas, para que el subrayado de la pestaña activa
          siga alineado con su base y no quede una raya suelta bajo los filtros. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:border-b lg:border-neutral-200">
        <div className="flex overflow-x-auto border-b border-neutral-200 lg:border-b-0">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setTipoTab(t.value)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px shrink-0 whitespace-nowrap ${
                tipoTab === t.value
                  ? 'border-amber-500 text-amber-600'
                  : 'border-transparent text-neutral-500 hover:text-neutral-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 pb-2 lg:pb-1">
          <div className="relative flex-1 min-w-[9rem] lg:flex-none">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" size={13} />
            <Input
              placeholder="Buscar..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8 h-8 text-sm border-neutral-200 bg-white w-full lg:w-44"
            />
          </div>
          <div className="flex gap-1">
            {(['ALL', 'activo', 'inactivo'] as ActivoFilter[]).map((f) => (
              <button
                key={f}
                onClick={() => setActivoFilter(f)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  activoFilter === f
                    ? 'bg-neutral-900 text-white'
                    : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                {f === 'ALL' ? 'Todos' : f === 'activo' ? 'Activos' : 'Inactivos'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="border border-neutral-200 rounded-lg py-16 text-center bg-white">
          <p className="text-sm text-neutral-400 mb-3">No se encontraron aliados</p>
          <Button size="sm" className="gap-1.5" onClick={openCreate}>
            <Plus size={14} />
            Crear primer aliado
          </Button>
        </div>
      ) : (
        <>
        {/* Móvil: una tarjeta por aliado.
            La tabla trae 8 columnas y la última son 8 iconos de 26px pegados —
            imposible de acertar con el dedo. Aquí los datos van etiquetados y las
            acciones se reparten en una fila de botones de 44px, con "Editar" como
            acción principal y el resto como iconos con su etiqueta accesible. */}
        <div className="flex flex-col gap-2 lg:hidden">
          {filtered.map((aliado) => (
            <div key={aliado.id} className="rounded-xl border border-neutral-200 bg-white p-3.5">
              <div className="flex items-start gap-3">
                {aliado.imagen ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={aliado.imagen}
                    alt={aliado.nombre}
                    className="w-11 h-11 rounded-md object-cover border border-neutral-200 shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-md bg-neutral-100 border border-dashed border-neutral-300 flex items-center justify-center shrink-0">
                    <ImageIcon size={16} className="text-neutral-300" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-neutral-900 break-words">
                    {aliado.nombre}
                  </p>
                  <div className="flex items-center gap-1.5 flex-wrap mt-1">
                    <Badge
                      variant="outline"
                      className={`text-[10px] font-medium h-5 ${TIPO_BADGE[aliado.tipo]}`}
                    >
                      {aliado.tipo}
                    </Badge>
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                        aliado.activo
                          ? 'bg-green-50 text-green-700 border-green-200'
                          : 'bg-neutral-100 text-neutral-500 border-neutral-200'
                      }`}
                    >
                      {aliado.activo ? 'Activo' : 'Inactivo'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-2 mt-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                    Código
                  </div>
                  <button
                    onClick={() => copyCode(aliado.codigo)}
                    className="inline-flex items-center gap-1.5 mt-0.5"
                  >
                    <span className="font-mono text-[13px] font-semibold text-neutral-800">
                      {aliado.codigo}
                    </span>
                    {copiedCodigo === aliado.codigo ? (
                      <Check size={13} className="text-green-600" />
                    ) : (
                      <Copy size={13} className="text-neutral-400" />
                    )}
                  </button>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                    Reservas
                  </div>
                  <div className="text-[13px] text-neutral-800 mt-0.5">
                    {aliado._count?.reservas ?? 0}
                  </div>
                </div>
                <div className="col-span-2 min-w-0">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                    Email
                  </div>
                  <div className="text-[13px] text-neutral-800 mt-0.5 break-all">
                    {aliado.email}
                  </div>
                </div>
                <div className="col-span-2 min-w-0">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                    Contacto
                  </div>
                  <div className="text-[13px] text-neutral-800 mt-0.5 break-words">
                    {aliado.contacto}
                  </div>
                </div>
              </div>

              <CorporativoCelda aliado={aliado} onToggle={() => handleToggleCorporativo(aliado)} className="mt-3 pt-3 border-t border-neutral-100" />

              <div className="flex items-center gap-1.5 mt-3 pt-3 border-t border-neutral-100">
                <Button
                  variant="outline"
                  className="h-11 flex-1 text-sm border-neutral-200 font-normal"
                  onClick={() => openEdit(aliado)}
                >
                  Editar
                </Button>
                <button
                  onClick={() => {
                    setConfiguringAliadoId(aliado.id)
                    setConfigDialogOpen(true)
                  }}
                  aria-label="Configurar precios"
                  className="w-11 h-11 flex-shrink-0 inline-flex items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 active:bg-neutral-100"
                >
                  <Settings size={16} />
                </button>
                <button
                  onClick={() => setWhatsappAliado(aliado)}
                  aria-label="Link de WhatsApp del aliado"
                  className="w-11 h-11 flex-shrink-0 inline-flex items-center justify-center rounded-lg border border-neutral-200 text-green-600 active:bg-green-50"
                >
                  <MessageCircle size={16} />
                </button>
                <button
                  onClick={() => setQrAliado(aliado)}
                  aria-label="QR del perfil del aliado"
                  className="w-11 h-11 flex-shrink-0 inline-flex items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 active:bg-neutral-100"
                >
                  <QrCode size={16} />
                </button>
                <button
                  onClick={() => copyLink(aliado.codigo)}
                  aria-label="Copiar link público"
                  className="w-11 h-11 flex-shrink-0 inline-flex items-center justify-center rounded-lg border border-neutral-200 text-neutral-500 active:bg-neutral-100"
                >
                  {copiedCodigo === `LINK-${aliado.codigo}` ? (
                    <Check size={16} className="text-green-600" />
                  ) : (
                    <Copy size={16} />
                  )}
                </button>
                <button
                  onClick={() => setDeleteTarget(aliado)}
                  aria-label="Eliminar aliado"
                  className="w-11 h-11 flex-shrink-0 inline-flex items-center justify-center rounded-lg border border-neutral-200 text-red-500 active:bg-red-50"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Escritorio: cada acción va en su propia columna con su nombre en el encabezado,
            para que se entienda qué hace cada botón sin pasar el mouse por encima. */}
        <div className="hidden lg:block border border-neutral-200 rounded-lg overflow-x-auto bg-white">
          <Table>
            <TableHeader>
              <TableRow className="bg-neutral-50 hover:bg-neutral-50">
                {['Nombre', 'Tipo', 'Código', 'Email', 'Contacto', 'Reservas', 'Estado', 'Corporativo (cupos)', 'Editar', 'Precios', 'Link aliado', 'QR', 'Link público', 'Link WhatsApp', 'Eliminar'].map((h) => (
                  <TableHead
                    key={h}
                    className="text-xs font-semibold text-neutral-500 py-2.5 first:pl-5 last:pr-5 whitespace-nowrap"
                  >
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((aliado) => (
                <TableRow key={aliado.id} className="hover:bg-neutral-50 transition-colors">
                  <TableCell className="py-3 pl-5">
                    <div className="flex items-center gap-3">
                      {aliado.imagen ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={aliado.imagen}
                          alt={aliado.nombre}
                          className="w-10 h-10 rounded-md object-cover border border-neutral-200 shrink-0"
                        />
                      ) : (
                        <div
                          className="w-10 h-10 rounded-md bg-neutral-100 border border-dashed border-neutral-300 flex items-center justify-center shrink-0"
                          title="Sin imagen"
                        >
                          <ImageIcon size={16} className="text-neutral-300" />
                        </div>
                      )}
                      <p className="text-sm font-semibold text-neutral-900">{aliado.nombre}</p>
                    </div>
                  </TableCell>
                  <TableCell className="py-3">
                    <Badge variant="outline" className={`text-[10px] font-medium h-5 ${TIPO_BADGE[aliado.tipo]}`}>
                      {aliado.tipo}
                    </Badge>
                  </TableCell>
                  <TableCell className="py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-neutral-800">{aliado.codigo}</span>
                      <button
                        onClick={() => copyCode(aliado.codigo)}
                        className="area-tactil-completa p-1 rounded hover:bg-neutral-100 transition-colors"
                        title="Copiar código"
                      >
                        {copiedCodigo === aliado.codigo
                          ? <Check size={12} className="text-green-600" />
                          : <Copy size={12} className="text-neutral-400" />}
                      </button>
                    </div>
                  </TableCell>
                  <TableCell className="py-3">
                    <span className="text-xs text-neutral-600 block max-w-[200px] truncate" title={aliado.email}>{aliado.email}</span>
                  </TableCell>
                  <TableCell className="py-3">
                    <span className="text-xs text-neutral-600">{aliado.contacto}</span>
                  </TableCell>
                  <TableCell className="py-3">
                    <span className="text-xs text-neutral-500">{aliado._count?.reservas ?? 0}</span>
                  </TableCell>
                  <TableCell className="py-3">
                    <label className="flex items-center gap-2 cursor-pointer" title={aliado.activo ? 'Desactivar aliado' : 'Activar aliado'}>
                      <Switch checked={aliado.activo} onCheckedChange={() => handleToggleActivo(aliado)} />
                      <span className={`text-[11px] font-medium ${aliado.activo ? 'text-green-700' : 'text-neutral-500'}`}>
                        {aliado.activo ? 'Activo' : 'Inactivo'}
                      </span>
                    </label>
                  </TableCell>
                  <TableCell className="py-3">
                    <CorporativoCelda aliado={aliado} onToggle={() => handleToggleCorporativo(aliado)} />
                  </TableCell>
                  <TableCell className="py-3">
                    <AccionBtn onClick={() => openEdit(aliado)} icon={<Pencil size={13} />} label="Editar" />
                  </TableCell>
                  <TableCell className="py-3">
                    <AccionBtn
                      onClick={() => {
                        setConfiguringAliadoId(aliado.id)
                        setConfigDialogOpen(true)
                      }}
                      icon={<Settings size={13} />}
                      label="Precios"
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <AccionBtn
                      onClick={() => handleGenerarLink(aliado.id)}
                      disabled={generatingLinkId === aliado.id}
                      icon={<Link size={13} />}
                      label="Generar"
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <AccionBtn onClick={() => setQrAliado(aliado)} icon={<QrCode size={13} />} label="Ver QR" />
                  </TableCell>
                  <TableCell className="py-3">
                    <AccionBtn
                      onClick={() => copyLink(aliado.codigo)}
                      icon={copiedCodigo === `LINK-${aliado.codigo}` ? <Check size={13} className="text-green-600" /> : <Copy size={13} />}
                      label={copiedCodigo === `LINK-${aliado.codigo}` ? 'Copiado' : 'Copiar'}
                    />
                  </TableCell>
                  <TableCell className="py-3">
                    <AccionBtn
                      onClick={() => setWhatsappAliado(aliado)}
                      icon={<MessageCircle size={13} />}
                      label="WhatsApp"
                    />
                  </TableCell>
                  <TableCell className="py-3 pr-5">
                    <AccionBtn
                      onClick={() => setDeleteTarget(aliado)}
                      icon={<Trash2 size={13} />}
                      label="Eliminar"
                      peligro
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        </>
      )}

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              {editingAliado ? 'Editar aliado' : 'Nuevo aliado'}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit}>
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-neutral-700">Nombre</Label>
                <Input
                  value={formData.nombre}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                  placeholder="Hotel Medellín Plaza"
                  required
                  className="h-9 text-sm border-neutral-200"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-neutral-700">Tipo</Label>
                <div className="flex gap-4">
                  {(['HOTEL', 'AIRBNB', 'AGENCIA'] as const).map((t) => (
                    <label key={t} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        value={t}
                        checked={formData.tipo === t}
                        onChange={() => setFormData({ ...formData, tipo: t })}
                        className="w-4 h-4"
                      />
                      <span className="text-sm text-neutral-700">{t.charAt(0) + t.slice(1).toLowerCase()}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-neutral-700">Email</Label>
                  <Input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="contacto@hotel.com"
                    required
                    className="h-9 text-sm border-neutral-200"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-neutral-700">Teléfono de contacto</Label>
                  <Input
                    value={formData.contacto}
                    onChange={(e) => setFormData({ ...formData, contacto: e.target.value })}
                    placeholder="+57 300 123 4567"
                    required
                    className="h-9 text-sm border-neutral-200"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-neutral-700">
                  Imagen del aliado (para la card pública de hoteles)
                </Label>
                <ImageUploader
                  currentImageUrl={formData.imagen}
                  onImageUploaded={(url) => setFormData({ ...formData, imagen: url })}
                  label=""
                />
              </div>

              {editingAliado && (
                <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-md">
                  <p className="text-xs text-neutral-500">
                    Código de acceso:{' '}
                    <span className="font-mono font-semibold text-neutral-800">{editingAliado.codigo}</span>
                  </p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">
                    El código se genera automáticamente y no puede modificarse
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between border border-neutral-200 rounded-lg p-3 bg-neutral-50">
                <div>
                  <p className="text-sm font-medium text-neutral-800">{formData.activo ? 'Activo' : 'Inactivo'}</p>
                  <p className="text-xs text-neutral-400">Estado del aliado</p>
                </div>
                <Switch
                  id="activo-aliado"
                  checked={formData.activo}
                  onCheckedChange={(checked) => setFormData({ ...formData, activo: checked })}
                />
              </div>

              <div className="border border-neutral-200 rounded-lg p-3 bg-neutral-50">
                <p className="text-sm font-medium text-neutral-800">Métodos de pago aceptados</p>
                <p className="text-xs text-neutral-400 mb-2">Qué opciones ven los clientes de este aliado al pagar</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { value: 'AMBOS', label: 'Ambos' },
                    { value: 'EFECTIVO', label: 'Solo efectivo' },
                    { value: 'TARJETA', label: 'Solo tarjeta' },
                  ] as const).map((opt) => {
                    const actual = formData.soloPagoTarjeta ? 'TARJETA' : formData.soloPagoEfectivo ? 'EFECTIVO' : 'AMBOS'
                    const selected = actual === opt.value
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setFormData({
                          ...formData,
                          soloPagoTarjeta: opt.value === 'TARJETA',
                          soloPagoEfectivo: opt.value === 'EFECTIVO',
                        })}
                        className={`text-xs font-medium rounded-md border px-2 py-1.5 transition-colors ${
                          selected
                            ? 'border-neutral-900 bg-neutral-900 text-white'
                            : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            <DialogFooter className="mt-4 gap-2">
              <Button type="button" variant="ghost" size="sm" className="text-sm" onClick={closeDialog}>
                Cancelar
              </Button>
              <Button type="submit" size="sm" className="text-sm" disabled={saving}>
                {saving ? 'Guardando...' : editingAliado ? 'Guardar cambios' : 'Crear aliado'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Config Precios — Large Modal Overlay */}
      {configDialogOpen && configuringAliadoId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-[96vw] h-[94vh] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-8 py-4 border-b border-neutral-200 shrink-0 bg-white">
              <div>
                <h2 className="text-lg font-semibold text-neutral-900">Configuración de precios y servicios</h2>
                <p className="text-sm text-neutral-500 mt-0.5">
                  {aliados.find(a => a.id === configuringAliadoId)?.nombre}
                </p>
              </div>
              <button
                onClick={() => setConfigDialogOpen(false)}
                className="p-2 rounded-lg hover:bg-neutral-100 text-neutral-500 hover:text-neutral-900 transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            {/* Scrollable content */}
            <div className="flex-1 overflow-y-auto px-8 py-6">
              <ConfiguracionPrecios
                aliadoId={configuringAliadoId}
                onClose={() => setConfigDialogOpen(false)}
                onSave={() => {
                  fetchAliados()
                  setConfigDialogOpen(false)
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Generated Link Dialog */}
      <Dialog open={linkDialogOpen} onOpenChange={(open) => { if (!open) { setLinkDialogOpen(false); setGeneratedLink(null); setCopiedLink(false) } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Link de aliado generado</DialogTitle>
          </DialogHeader>
          <div className="py-2 space-y-3">
            <p className="text-sm text-neutral-600">Comparte este link con el aliado para que sus clientes puedan reservar directamente:</p>
            <div className="flex items-center gap-2 p-3 bg-neutral-50 border border-neutral-200 rounded-md">
              <span className="text-xs font-mono text-neutral-700 break-all flex-1">{generatedLink}</span>
              <button
                onClick={handleCopyGeneratedLink}
                className="shrink-0 p-1.5 rounded hover:bg-neutral-200 transition-colors"
                title="Copiar link"
              >
                {copiedLink
                  ? <Check size={14} className="text-green-600" />
                  : <Copy size={14} className="text-neutral-500" />}
              </button>
            </div>
            <p className="text-xs text-neutral-400">Este link reemplaza cualquier link anterior del aliado.</p>
          </div>
          <DialogFooter>
            <Button size="sm" className="text-sm" onClick={() => { setLinkDialogOpen(false); setGeneratedLink(null); setCopiedLink(false) }}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base">¿Eliminar aliado?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm">
              Esta acción borrará definitivamente a &quot;{deleteTarget?.nombre}&quot; y no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="text-sm h-9">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="text-sm h-9 bg-red-600 hover:bg-red-700 text-white"
              onClick={handleDelete}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* QR del perfil del aliado */}
      <AliadoQRModal
        open={!!qrAliado}
        onClose={() => setQrAliado(null)}
        aliado={qrAliado ? { nombre: qrAliado.nombre, codigo: qrAliado.codigo } : null}
      />

      {/* Link de WhatsApp con mensaje "soy huésped de <aliado>" */}
      <AliadoWhatsAppModal
        open={!!whatsappAliado}
        onClose={() => setWhatsappAliado(null)}
        aliado={whatsappAliado ? { nombre: whatsappAliado.nombre, codigo: whatsappAliado.codigo } : null}
      />
    </div>
  )
}

function AccionBtn({
  onClick,
  icon,
  label,
  disabled,
  peligro,
}: {
  onClick: () => void
  icon: React.ReactNode
  label: string
  disabled?: boolean
  peligro?: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
        peligro ? 'text-neutral-500 hover:text-red-600 hover:bg-red-50' : 'text-neutral-600 hover:text-amber-700 hover:bg-amber-50'
      }`}
    >
      {icon}
      {label}
    </button>
  )
}

/**
 * Servicio corporativo por cupos: interruptor + acceso a su configuración (horas,
 * precio por persona de cada hora y link para compartir con los funcionarios).
 */
function CorporativoCelda({
  aliado,
  onToggle,
  className = '',
}: {
  aliado: Aliado
  onToggle: () => void
  className?: string
}) {
  const activo = !!aliado.corporativoActivo
  const eventos = aliado._count?.eventosCorporativos ?? 0
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <label className="flex items-center gap-2 cursor-pointer">
        <Switch checked={activo} onCheckedChange={onToggle} aria-label="Servicio corporativo por cupos" />
        <span className={`text-[11px] font-medium whitespace-nowrap ${activo ? 'text-amber-700' : 'text-neutral-400'}`}>
          <span className="lg:hidden">Corporativo (cupos): </span>
          {activo ? 'Activado' : 'Desactivado'}
        </span>
      </label>
      {activo && (
        <NextLink
          href={`/admin/dashboard/corporativo?aliado=${aliado.id}`}
          className="inline-flex items-center gap-1 text-[11px] text-amber-700 hover:underline whitespace-nowrap"
        >
          <Building2 size={11} />
          {eventos > 0 ? 'Configurar horas, precios y link' : 'Crear horas, precios y link'}
        </NextLink>
      )}
    </div>
  )
}
