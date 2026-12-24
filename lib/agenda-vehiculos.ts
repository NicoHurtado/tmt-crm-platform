// lib/agenda-vehiculos.ts — validación de la ficha de un vehículo de la agenda.
import { AgendaError } from '@/lib/agenda-server';
import { numeroWhatsApp } from '@/lib/agenda';

const texto = (v: unknown, max = 120) => String(v ?? '').trim().slice(0, max);

/** Solo devuelve los campos que vienen en el body. */
export function leerVehiculo(body: Record<string, unknown>) {
    const v: {
        placa?: string; tipo?: string; capacidad?: number; conductorHabitual?: string; celularConductor?: string;
        vinculacion?: 'PROPIO' | 'AFILIADO'; notas?: string | null; activo?: boolean;
    } = {};
    if (body.placa !== undefined) {
        v.placa = texto(body.placa).toUpperCase().replace(/[\s-]/g, '');
        if (!/^[A-Z0-9]{5,7}$/.test(v.placa)) throw new AgendaError(400, 'La placa no es válida');
    }
    if (body.tipo !== undefined) {
        v.tipo = texto(body.tipo);
        if (!v.tipo) throw new AgendaError(400, 'Falta el tipo de vehículo');
    }
    if (body.capacidad !== undefined) {
        v.capacidad = Number(body.capacidad);
        if (!Number.isInteger(v.capacidad) || v.capacidad < 1 || v.capacidad > 100) {
            throw new AgendaError(400, 'La capacidad debe ser un número entre 1 y 100');
        }
    }
    if (body.conductorHabitual !== undefined) v.conductorHabitual = texto(body.conductorHabitual);
    if (body.celularConductor !== undefined) {
        v.celularConductor = texto(body.celularConductor, 30);
        if (v.celularConductor && !numeroWhatsApp(v.celularConductor)) {
            throw new AgendaError(400, 'El celular del conductor no es válido');
        }
    }
    if (body.vinculacion !== undefined) {
        if (body.vinculacion !== 'PROPIO' && body.vinculacion !== 'AFILIADO') throw new AgendaError(400, 'Vinculación no válida');
        v.vinculacion = body.vinculacion;
    }
    if (body.notas !== undefined) v.notas = texto(body.notas, 2000) || null;
    if (body.activo !== undefined) v.activo = body.activo === true;
    return v;
}
