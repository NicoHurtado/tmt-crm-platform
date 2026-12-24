import { NextRequest } from 'next/server';
import { desdeHoraColombia } from '@/lib/agenda';
import { AgendaError, vehiculosDisponibles } from '@/lib/agenda-server';
import { responder } from '@/lib/agenda-api';

export const dynamic = 'force-dynamic';

/** GET ?inicio=YYYY-MM-DDTHH:mm&fin=…&pax=N[&excluir=idBloqueo] — vehículos libres y con cupo. */
export async function GET(req: NextRequest) {
    return responder(async () => {
        const q = new URL(req.url).searchParams;
        const inicio = desdeHoraColombia(q.get('inicio'));
        const fin = desdeHoraColombia(q.get('fin'));
        const pax = Number(q.get('pax') || 0);
        if (!inicio || !fin || fin <= inicio) throw new AgendaError(400, 'Horario no válido');
        if (!Number.isInteger(pax) || pax < 0) throw new AgendaError(400, 'El número de pasajeros no es válido');
        return vehiculosDisponibles(inicio, fin, pax, q.get('excluir') || undefined);
    });
}
