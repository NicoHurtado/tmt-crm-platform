'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Check, Copy, Download, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { linkWhatsAppAliado, mensajeWhatsAppAliado } from '@/lib/aliado-whatsapp-link'

interface AliadoWhatsAppModalProps {
  open: boolean
  onClose: () => void
  aliado: { nombre: string; codigo: string } | null
}

const QR_SIZE = 220

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'aliado'
}

/**
 * Link de WhatsApp para que el aliado lo comparta con sus huéspedes: abre nuestro chat con
 * un mensaje ya escrito que dice de parte de qué aliado vienen. También como QR imprimible.
 */
export default function AliadoWhatsAppModal({ open, onClose, aliado }: AliadoWhatsAppModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)

  const link = aliado ? linkWhatsAppAliado(aliado.nombre) : ''
  const mensaje = aliado ? mensajeWhatsAppAliado(aliado.nombre) : ''

  useEffect(() => {
    setQrDataUrl(null)
    setCopiado(false)
    if (!open || !link) return
    let cancelled = false
    QRCode.toDataURL(link, { width: QR_SIZE, margin: 4 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch((err) => console.error('Error generando QR de WhatsApp:', err))
    return () => {
      cancelled = true
    }
  }, [open, link])

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopiado(true)
      toast.success('Link de WhatsApp copiado')
      setTimeout(() => setCopiado(false), 2000)
    } catch {
      toast.error('No se pudo copiar. Selecciona el link y cópialo a mano.')
    }
  }

  // QR + nombre del aliado + "Escríbenos por WhatsApp", listo para imprimir en recepción.
  const descargarQR = () => {
    if (!qrDataUrl || !aliado) return
    const img = new Image()
    img.onload = () => {
      const padding = 24
      const captionHeight = 76
      const out = document.createElement('canvas')
      out.width = img.width + padding * 2
      out.height = img.height + padding * 2 + captionHeight
      const ctx = out.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, out.width, out.height)
      ctx.drawImage(img, padding, padding)
      ctx.textAlign = 'center'
      ctx.fillStyle = '#0A0A0A'
      ctx.font = '600 18px system-ui, sans-serif'
      ctx.fillText(aliado.nombre, out.width / 2, img.height + padding + 30, out.width - padding * 2)
      ctx.fillStyle = '#525252'
      ctx.font = '400 14px system-ui, sans-serif'
      ctx.fillText('Transporte · Escríbenos por WhatsApp', out.width / 2, img.height + padding + 56, out.width - padding * 2)
      const a = document.createElement('a')
      a.href = out.toDataURL('image/png')
      a.download = `qr-whatsapp-${slugify(aliado.nombre)}.png`
      a.click()
    }
    img.src = qrDataUrl
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">Link de WhatsApp del aliado</DialogTitle>
        </DialogHeader>

        {aliado && (
          <div className="space-y-4 py-1">
            <p className="text-sm text-neutral-600">
              Compártelo con <span className="font-medium text-neutral-900">{aliado.nombre.trim()}</span>
              {'. Cuando un huésped lo abre, nos escribe por WhatsApp con este mensaje ya escrito y la reserva queda a nombre del aliado:'}
            </p>

            <div className="rounded-lg bg-[#DCF8C6] px-3 py-2 text-sm text-neutral-800 shadow-sm">{mensaje}</div>

            <div className="flex items-center gap-2 p-2.5 bg-neutral-50 border border-neutral-200 rounded-md">
              <span className="text-xs font-mono text-neutral-700 break-all flex-1 select-all">{link}</span>
              <button
                onClick={copiar}
                className="shrink-0 p-1.5 rounded hover:bg-neutral-200 transition-colors"
                aria-label="Copiar link de WhatsApp"
              >
                {copiado ? <Check size={14} className="text-green-600" /> : <Copy size={14} className="text-neutral-500" />}
              </button>
            </div>

            <div className="flex flex-col items-center gap-2">
              <div
                className="rounded-lg border border-neutral-200 p-2 bg-white flex items-center justify-center"
                style={{ width: QR_SIZE + 16, height: QR_SIZE + 16 }}
              >
                {qrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrDataUrl} alt={`QR de WhatsApp de ${aliado.nombre}`} width={QR_SIZE} height={QR_SIZE} />
                ) : (
                  <span className="text-sm text-neutral-400">Generando QR…</span>
                )}
              </div>
              <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-800 underline"
              >
                <ExternalLink size={12} />
                Probar el link
              </a>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={descargarQR} disabled={!qrDataUrl}>
            <Download size={15} className="mr-1.5" />
            Descargar QR
          </Button>
          <Button type="button" onClick={copiar} disabled={!link}>
            {copiado ? <Check size={15} className="mr-1.5" /> : <Copy size={15} className="mr-1.5" />}
            {copiado ? 'Copiado' : 'Copiar link'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
