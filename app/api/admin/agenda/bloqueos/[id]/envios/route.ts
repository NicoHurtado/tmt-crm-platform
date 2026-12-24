import { NextRequest } from 'next/server';
import { registrarEnvio } from '@/lib/agenda-server';
import { leerBody, responder } from '@/lib/agenda-api';

export const dynamic = 'force-dynamic';

/** Registra que se abrió WhatsApp con el mensaje de este servicio. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
    return responder(async (usuario) => {
        const body = await leerBody(req);
        return registrarEnvio(params.id, body.version, body.medio, usuario);
    }, 201);
}
