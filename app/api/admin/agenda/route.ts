import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { desdeHoraColombia } from '@/lib/agenda';
import { AgendaError, INCLUDE_BLOQUEO, aBloqueoAgenda, conductoresDeAgenda, reservasDelRango, sincronizarReservas } from '@/lib/agenda-server';
import { responder } from '@/lib/agenda-api';

export const dynamic = 'force-dynamic';

const MAX_DIAS = 100;

/**
 * GET /api/admin/agenda?desde=YYYY-MM-DD&hasta=YYYY-MM-DD[&placa=]
 * Vehículos, horarios del rango (ambos días incluidos) y reservas (todas menos las canceladas).
 */
export async function GET(req: NextRequest) {
    return responder(async () => {
        const q = new URL(req.url).searchParams;
        const desde = desdeHoraColombia(`${q.get('desde')}T00:00`);
        const ultimo = desdeHoraColombia(`${q.get('hasta') ?? q.get('desde')}T00:00`);
        if (!desde || !ultimo || ultimo < desde) throw new AgendaError(400, 'Rango de fechas no válido');
        const hasta = new Date(ultimo.getTime() + 24 * 3600_000);
        if (hasta.getTime() - desde.getTime() > MAX_DIAS * 24 * 3600_000) throw new AgendaError(400, 'Rango demasiado largo');
        const placa = q.get('placa')?.trim().toUpperCase();

        await sincronizarReservas();
        const conductores = await conductoresDeAgenda();
        const [vehiculos, bloqueos, reservas] = await Promise.all([
            prisma.vehiculoFlota.findMany({ orderBy: [{ activo: 'desc' }, { placa: 'asc' }] }),
            prisma.bloqueoVehiculo.findMany({
                where: { inicio: { lt: hasta }, fin: { gt: desde }, ...(placa ? { vehiculo: { placa } } : {}) },
                include: INCLUDE_BLOQUEO,
                orderBy: { inicio: 'asc' },
            }),
            placa ? [] : reservasDelRango(desde, hasta),
        ]);
        // `sinAsignar`: para las pantallas que sigan abiertas con la versión anterior.
        return { vehiculos, conductores, bloqueos: bloqueos.map(aBloqueoAgenda), reservas, sinAsignar: reservas.filter((r) => !r.asignada) };
    });
}
