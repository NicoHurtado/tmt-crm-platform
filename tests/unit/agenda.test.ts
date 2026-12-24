import { describe, it, expect } from 'vitest';
import {
    aHoraColombia, conductorDe, desdeHoraColombia, duracionSugerida, linkWhatsApp, mensajeConductor,
    numeroWhatsApp, seCruzan, type BloqueoAgenda, type VehiculoAgenda,
} from '@/lib/agenda';

const h = (hhmm: string) => new Date(`2026-12-28T${hhmm}:00-05:00`);
const tramo = (a: string, b: string) => ({ inicio: h(a), fin: h(b) });

const vehiculo: VehiculoAgenda = {
    id: 'v1', placa: 'AAA111', tipo: 'Van', capacidad: 10, conductorHabitual: 'Carlos', celularConductor: '300 123 4567',
    vinculacion: 'PROPIO', notas: null, activo: true,
};
const bloqueo: BloqueoAgenda = {
    id: 'b1', vehiculoId: 'v1', placa: 'AAA111', estado: 'CONFIRMADO', inicio: h('15:00').toISOString(), fin: h('16:30').toISOString(),
    origen: 'manual', cliente: 'Ana Gómez', celular: '+57 311 000 0000', recogida: 'Aeropuerto JMC', destino: 'El Poblado', pasajeros: 3,
    valorServicio: 140000, comision: null, conductorReemplazo: '', celularReemplazo: '', notas: '', version: 1,
    reservaId: null, reservaCodigo: null, motivoLiberacion: null, envio: 'sin_enviar', ultimoEnvio: null,
};

describe('agenda de vehículos: reglas', () => {
    it('detecta cruces y permite servicios pegados', () => {
        expect(seCruzan(tramo('08:00', '10:00'), tramo('09:59', '11:00'))).toBe(true);
        expect(seCruzan(tramo('08:00', '12:00'), tramo('09:00', '10:00'))).toBe(true);
        expect(seCruzan(tramo('08:00', '10:00'), tramo('10:00', '11:00'))).toBe(false);
        expect(seCruzan(tramo('08:00', '10:00'), tramo('10:00', '11:00'), 30)).toBe(true);
    });

    it('interpreta las horas en hora de Colombia y rechaza fechas imposibles', () => {
        expect(desdeHoraColombia('2026-12-28T20:00')?.toISOString()).toBe('2026-12-29T01:00:00.000Z');
        expect(aHoraColombia('2026-12-29T01:00:00.000Z')).toBe('2026-12-28T20:00');
        for (const mala of ['2026-02-31T10:00', '2026-12-28T25:00', '2026-12-28', '', null]) expect(desdeHoraColombia(mala)).toBeNull();
    });

    it('sugiere la duración según el servicio', () => {
        expect(duracionSugerida({ cantidadHoras: 5, duracion: 'Por hora' })).toBe(300);
        expect(duracionSugerida({ duracion: '8-10 horas' })).toBe(600);
        expect(duracionSugerida({ duracion: '60-90 min' })).toBe(90);
        expect(duracionSugerida({ duracion: 'Variable', categoria: 'AEROPUERTO' })).toBe(90);
        expect(duracionSugerida({ duracion: 'Full day' })).toBe(600);
    });

    it('nunca manda al celular del habitual un servicio que hace el reemplazo', () => {
        expect(conductorDe(bloqueo, vehiculo)).toEqual({ nombre: 'Carlos', celular: '300 123 4567' });
        expect(conductorDe({ conductorReemplazo: 'Luis', celularReemplazo: '' }, vehiculo)).toEqual({ nombre: 'Luis', celular: '' });
    });

    it('arma el link de WhatsApp del conductor y el del grupo', () => {
        expect(numeroWhatsApp('300 123 4567')).toBe('573001234567');
        expect(numeroWhatsApp('+57 300 123 4567')).toBe('573001234567');
        expect(numeroWhatsApp('123')).toBe('');
        expect(linkWhatsApp('Hola & chao', '3001234567')).toBe('https://wa.me/573001234567?text=Hola%20%26%20chao');
        expect(linkWhatsApp('Hola')).toBe('https://wa.me/?text=Hola');
    });

    it('escribe el mensaje con la plantilla y omite lo que está vacío', () => {
        const m = mensajeConductor(bloqueo, vehiculo);
        expect(m).toMatch(/^\*Servicio asignado - TMT\*\nConductor: Carlos\nVehículo: Van - AAA111\nInicio: /);
        expect(m).toContain('Valor del servicio: $140.000');
        expect(m).not.toContain('Comisión');
        expect(m).not.toContain('Notas');
        expect(m).toMatch(/Por favor confirme de recibido\.$/);
        expect(mensajeConductor({ ...bloqueo, envio: 'reenviar' }, vehiculo)).toContain('*Servicio actualizado - TMT*');
        const c = mensajeConductor({ ...bloqueo, estado: 'CANCELADO' }, vehiculo);
        expect(c).toContain('*Servicio CANCELADO - TMT*');
        expect(c).not.toContain('Contacto');
    });
});
