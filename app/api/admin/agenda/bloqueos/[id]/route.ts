import { NextRequest } from 'next/server';
import { actualizarBloqueo } from '@/lib/agenda-server';
import { leerBody, responder } from '@/lib/agenda-api';

export const dynamic = 'force-dynamic';

/** Edita, reprograma o cancela. Reprogramar libera el horario anterior y valida el nuevo. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
    return responder(async () => actualizarBloqueo(params.id, await leerBody(req)));
}
