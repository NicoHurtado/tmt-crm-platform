'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { pagoDe, porVerificarEnBanco } from '@/lib/transferencia'

interface Props {
  reserva: { id: string; estado: string; datos?: unknown }
  onListo: () => void
}

/** Aviso para que el equipo confirme en el banco una transferencia que el agente aceptó con el comprobante. */
export default function VerificarTransferencia({ reserva, onListo }: Props) {
  const [guardando, setGuardando] = useState(false)
  const pago = pagoDe(reserva.datos)
  const noLlego = pago.verificadaBanco === false
  if (!porVerificarEnBanco(reserva) && !noLlego) return null

  const marcar = async (llego: boolean) => {
    setGuardando(true)
    try {
      const res = await fetch(`/api/admin/reservas/${reserva.id}/verificar-transferencia`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ llego }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'No se pudo guardar')
      toast.success(llego ? 'Transferencia verificada' : 'Quedó marcada como no recibida')
      onListo()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 ${noLlego ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
      <p className="text-sm">
        <strong>{noLlego ? 'La transferencia no aparece en el banco' : 'Transferencia por verificar en el banco'}</strong>
        {' · '}Comprobante {pago.comprobante?.numero} del {pago.comprobante?.fecha}
        {pago.montoPagado ? ` · $${Number(pago.montoPagado).toLocaleString('es-CO')}` : ''}
      </p>
      <div className="flex gap-2">
        <Button size="sm" disabled={guardando} onClick={() => marcar(true)}>Sí llegó</Button>
        {!noLlego && <Button size="sm" variant="outline" disabled={guardando} onClick={() => marcar(false)}>No llegó</Button>}
      </div>
    </div>
  )
}
