// lib/agenda-api.ts — sesión y errores comunes de las rutas de la agenda.
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { AgendaError } from '@/lib/agenda-server';

/** Correo de quien está en el backoffice. Los aliados no tienen usuario, así que nunca pasan de aquí. */
export async function exigirUsuario(): Promise<string> {
    const session = await getServerSession(authOptions);
    if (!session?.user) throw new AgendaError(401, 'No autorizado');
    return session.user.email || session.user.name || 'admin';
}

/** Ejecuta la ruta y convierte los errores conocidos en respuestas claras. */
export async function responder(fn: (usuario: string) => Promise<unknown>, status = 200) {
    try {
        const data = await fn(await exigirUsuario());
        return NextResponse.json({ success: true, data }, { status });
    } catch (e) {
        if (e instanceof AgendaError) {
            return NextResponse.json({ success: false, error: e.message, ...e.detalle }, { status: e.status });
        }
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
            return NextResponse.json({ success: false, error: 'Ya hay un vehículo con esa placa' }, { status: 409 });
        }
        console.error('Error en la agenda:', e);
        return NextResponse.json({ success: false, error: 'Error interno de la agenda' }, { status: 500 });
    }
}

export async function leerBody(req: Request): Promise<Record<string, unknown>> {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AgendaError(400, 'Datos no válidos');
    return body as Record<string, unknown>;
}
