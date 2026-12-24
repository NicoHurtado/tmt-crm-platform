import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { AgendaError } from '@/lib/agenda-server';
import { leerBody, responder } from '@/lib/agenda-api';
import { leerVehiculo } from '@/lib/agenda-vehiculos';

export const dynamic = 'force-dynamic';

export async function GET() {
    return responder(async () => prisma.vehiculoFlota.findMany({ orderBy: [{ activo: 'desc' }, { placa: 'asc' }] }));
}

export async function POST(req: NextRequest) {
    return responder(async () => {
        const { placa, tipo, capacidad, ...resto } = leerVehiculo(await leerBody(req));
        if (!placa || !tipo || !capacidad) throw new AgendaError(400, 'Faltan la placa, el tipo o la capacidad');
        return prisma.vehiculoFlota.create({ data: { placa, tipo, capacidad, ...resto } });
    }, 201);
}
