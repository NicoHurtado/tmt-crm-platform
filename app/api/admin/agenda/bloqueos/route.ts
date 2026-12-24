import { NextRequest } from 'next/server';
import { crearBloqueo } from '@/lib/agenda-server';
import { leerBody, responder } from '@/lib/agenda-api';

export const dynamic = 'force-dynamic';

/** Ocupa un vehículo. Responde 409 con el horario existente si se cruza. */
export async function POST(req: NextRequest) {
    return responder(async (usuario) => crearBloqueo(await leerBody(req), usuario), 201);
}
