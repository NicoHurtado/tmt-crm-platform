import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { AgendaError, INCLUDE_BLOQUEO, aBloqueoAgenda, sincronizarReservas } from '@/lib/agenda-server';
import { leerBody, responder } from '@/lib/agenda-api';
import { leerVehiculo } from '@/lib/agenda-vehiculos';

export const dynamic = 'force-dynamic';

/** Ficha del vehículo con sus próximos servicios. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
    return responder(async () => {
        await sincronizarReservas();
        const vehiculo = await prisma.vehiculoFlota.findUnique({ where: { id: params.id } });
        if (!vehiculo) throw new AgendaError(404, 'Ese vehículo no existe');
        const proximos = await prisma.bloqueoVehiculo.findMany({
            where: { vehiculoId: params.id, estado: { not: 'CANCELADO' }, fin: { gte: new Date() } },
            include: INCLUDE_BLOQUEO,
            orderBy: { inicio: 'asc' },
            take: 50,
        });
        return { vehiculo, proximos: proximos.map(aBloqueoAgenda) };
    });
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
    return responder(async () => {
        const data = leerVehiculo(await leerBody(req));
        return prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT "id" FROM "VehiculoFlota" WHERE "id" = ${params.id} FOR UPDATE`;
            const antes = await tx.vehiculoFlota.findUnique({ where: { id: params.id } });
            if (!antes) throw new AgendaError(404, 'Ese vehículo no existe');
            const futuros = { vehiculoId: params.id, estado: { not: 'CANCELADO' as const }, fin: { gte: new Date() } };
            if (data.activo === false && antes.activo && (await tx.bloqueoVehiculo.count({ where: futuros }))) {
                throw new AgendaError(409, 'Tiene servicios pendientes: reasígnalos o cancélalos antes de desactivarlo');
            }
            if (data.capacidad && data.capacidad < antes.capacidad
                && (await tx.bloqueoVehiculo.count({ where: { ...futuros, pasajeros: { gt: data.capacidad } } }))) {
                throw new AgendaError(409, 'Tiene servicios próximos con más pasajeros que esa capacidad');
            }
            // El mensaje al conductor lleva estos datos: lo ya enviado debe volver a enviarse.
            const cambiaMensaje = (['placa', 'tipo', 'conductorHabitual', 'celularConductor'] as const)
                .some((k) => data[k] !== undefined && data[k] !== antes[k]);
            if (cambiaMensaje) {
                await tx.bloqueoVehiculo.updateMany({
                    where: { ...futuros, envios: { some: {} } }, data: { version: { increment: 1 } },
                });
            }
            return tx.vehiculoFlota.update({ where: { id: params.id }, data });
        });
    });
}
