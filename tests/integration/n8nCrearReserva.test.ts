import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Cálculo de precio REAL (recalcularPrecioWebDirecto / totalPorPersona): solo se mockea la BD.
vi.mock('@/lib/prisma', () => ({
    prisma: {
        servicio: { findFirst: vi.fn(), findMany: vi.fn() },
        reserva: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
        municipioConfig: { findMany: vi.fn() },
        aliado: { findMany: vi.fn() },
        servicioAliado: { findUnique: vi.fn() },
    },
}));

vi.mock('@/lib/email-service', () => ({
    sendPendientePagoEmail: vi.fn().mockResolvedValue(undefined),
    sendReservaConfirmadaEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/google-calendar-service', () => ({
    createCalendarEvent: vi.fn().mockResolvedValue('evt-1'),
}));

vi.mock('crypto', async () => {
    const actual = await vi.importActual<typeof import('crypto')>('crypto');
    return { ...actual, randomInt: vi.fn().mockReturnValue(0) };
});

const VEHICULOS = [
    { vehiculoId: 'veh-auto', precio: 140_000, precioOlaya: 100_000, vehiculo: { id: 'veh-auto', nombre: 'Auto 1 - 3', capacidadMinima: 1, capacidadMaxima: 3 } },
    { vehiculoId: 'veh-van', precio: 220_000, precioOlaya: 180_000, vehiculo: { id: 'veh-van', nombre: 'Van 5 - 8', capacidadMinima: 5, capacidadMaxima: 8 } },
];

const base = {
    activo: true,
    esAeropuerto: false,
    esPorHoras: false,
    esCompartido: false,
    esMunicipal: false,
    esTraslado: true,
    aplicaRecargoNocturno: false,
    montoRecargoNocturno: null,
    recargoNocturnoInicio: null,
    recargoNocturnoFin: null,
    configuracion: { camposCustom: [] },
    vehiculosPermitidos: VEHICULOS,
};

const servicioAeropuerto = {
    ...base,
    id: 'svc-aeropuerto',
    tipoServicio: 'AEROPUERTO',
    nombre: { es: 'Traslado Privado Aeropuerto', en: 'Private Airport Transfer' },
    esAeropuerto: true,
    aplicaRecargoNocturno: true,
    montoRecargoNocturno: 20_000,
    recargoNocturnoInicio: '22:00',
    recargoNocturnoFin: '03:00',
    configuracion: {
        camposCustom: [
            {
                clave: 'Posterairport', etiqueta: { es: 'Póster aeropuerto', en: 'Airport poster' },
                tipo: 'SWITCH', requerido: false, orden: 0, tienePrecio: true, precioUnitario: 15_000,
            },
        ],
    },
};

const servicioTraslado = {
    ...base,
    id: 'svc-guatape',
    tipoServicio: 'TOUR_GUATAPE',
    nombre: { es: 'Traslado Guatapé', en: 'Guatapé Transfer' },
};

const servicioPorPersona = {
    ...base,
    id: 'svc-comuna13',
    tipoServicio: 'CITY_TOUR',
    nombre: { es: 'Tour Comuna 13', en: 'Comuna 13 Tour' },
    configuracion: { camposCustom: [], tipoTarifa: 'POR_PERSONA', preciosPorPersona: { p1: 300_000, p2: 270_000, p3: 250_000 } },
    vehiculosPermitidos: [],
};

const servicioPorHoras = {
    ...base,
    id: 'svc-horas',
    tipoServicio: 'POR_HORAS',
    nombre: { es: 'Disposición por Horas', en: 'By the Hour' },
    esPorHoras: true,
    vehiculosPermitidos: [{ ...VEHICULOS[0], precio: 65_000 }],
};

const FUTURA = '2099-12-12';

const ALIADOS = [
    { id: 'al-amoblados', nombre: 'AMOBLADOS VELASQUEZ ', codigo: '982705', tipo: 'AIRBNB', email: 'amoblados@test.com', soloPagoTarjeta: false, soloPagoEfectivo: false },
    { id: 'al-housy', nombre: 'HOUSY HOST ', codigo: '697025', tipo: 'AIRBNB', email: 'housy@test.com', soloPagoTarjeta: true, soloPagoEfectivo: false },
];

const servicioTourPrivado = {
    ...base,
    id: 'svc-jardin',
    tipoServicio: 'OTRO',
    esTraslado: false,
    nombre: { es: 'Full Day Jardín', en: 'Jardín Full Day' },
};

/** YYYY-MM-DD en hora Colombia, desplazado `dias` desde hoy. */
function diaBogota(dias: number): string {
    const d = new Date(Date.now() - 5 * 3600_000);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}

function req(body: unknown, key = 'test-key') {
    return new Request('http://localhost/api/n8n/reservas/crear', {
        method: 'POST',
        headers: { 'x-api-key': key },
        body: JSON.stringify(body),
    });
}

const cliente = {
    nombreCliente: 'Yesid Bustamante',
    whatsappCliente: '573001234567',
    emailCliente: 'Yecabusa23@Gmail.com ',
};

describe('POST /api/n8n/reservas/crear', () => {
    let POST: (req: Request) => Promise<Response>;
    let prisma: any;

    beforeEach(async () => {
        vi.clearAllMocks();
        process.env.N8N_API_KEY = 'test-key';
        process.env.NEXT_PUBLIC_APP_URL = 'https://www.medellintransportes.com';
        const prismaMod = await import('@/lib/prisma');
        prisma = prismaMod.prisma;
        prisma.servicio.findFirst.mockResolvedValue(servicioTraslado);
        prisma.reserva.findUnique.mockResolvedValue(null);
        prisma.reserva.findFirst.mockResolvedValue(null);
        prisma.reserva.create.mockImplementation(async ({ data }: any) => data);
        prisma.municipioConfig.findMany.mockResolvedValue([
            { id: 'mc-rionegro', nombreES: 'Rionegro', nombreEN: 'Rionegro', recargo: 40_000 },
        ]);
        prisma.aliado.findMany.mockResolvedValue(ALIADOS);
        prisma.servicioAliado.findUnique.mockResolvedValue(null);
        const mod = await import('@/app/api/n8n/reservas/crear/route');
        POST = mod.POST as any;
    });

    afterEach(() => vi.resetModules());

    it('devuelve 401 sin API key', async () => {
        vi.stubEnv('N8N_API_KEY', '');
        const res = await POST(req({}, ''));
        vi.unstubAllEnvs();
        expect(res.status).toBe(401);
    });

    it('un reintento idéntico devuelve la reserva ya creada en vez de duplicarla', async () => {
        const body = { ...cliente, servicioId: 'svc-traslado', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, formaPago: 'EFECTIVO' };
        prisma.reserva.findFirst.mockResolvedValue({ codigo: 'YACREADA', datos: { formaPago: 'EFECTIVO', pago: { modalidad: 'EFECTIVO_DIA_SERVICIO' } } });
        const data = await (await POST(req(body))).json();
        expect(data).toMatchObject({ success: true, codigo: 'YACREADA', estadoReserva: 'CONFIRMADA' });
        expect(prisma.reserva.create).not.toHaveBeenCalled();

        // Otra forma de pago, o una corrección explícita, sí crea una reserva nueva.
        await POST(req({ ...body, formaPago: 'BOLD' }));
        expect(prisma.reserva.create).toHaveBeenCalledTimes(1);
        await POST(req({ ...body, reemplazaCodigo: 'YACREADA' }));
        expect(prisma.reserva.create).toHaveBeenCalledTimes(2);
    });

    it('devuelve 400 si faltan campos requeridos', async () => {
        const res = await POST(req({ nombreCliente: 'Juan' }));
        expect(res.status).toBe(400);
        const data = await res.json();
        expect(data.success).toBe(false);
        expect(data.error).toContain('requeridos');
    });

    it('devuelve 400 si el servicio no existe', async () => {
        prisma.servicio.findFirst.mockResolvedValue(null);
        const res = await POST(req({ ...cliente, servicioId: 'x', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2 }));
        expect(res.status).toBe(400);
        expect((await res.json()).status).toBe('servicio_no_encontrado');
    });

    it('devuelve 400 si no hay vehículo para la cantidad de pasajeros', async () => {
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 50 }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toContain('pasajeros');
    });

    it('devuelve 400 si numeroPasajeros es 0', async () => {
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 0 }));
        expect(res.status).toBe(400);
    });

    it('devuelve 400 si la fecha es inválida o ya pasó', async () => {
        const r1 = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: 'not-a-date', hora: '07:00', numeroPasajeros: 2 }));
        expect(r1.status).toBe(400);
        const r2 = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: '2020-01-01', hora: '07:00', numeroPasajeros: 2 }));
        expect(r2.status).toBe(400);
        expect((await r2.json()).status).toBe('fecha_pasada');
    });

    it('devuelve 400 si el correo es inválido', async () => {
        const res = await POST(req({ ...cliente, emailCliente: 'no-es-correo', servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2 }));
        expect(res.status).toBe(400);
    });

    it('crea un traslado con el vehículo adecuado y devuelve la URL de la cotización', async () => {
        const res = await POST(req({
            ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2,
            lugarRecogida: 'Hotel Belisario, El Poblado', trasladoDestino: 'Guatapé', notas: '3 maletas',
        }));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.success).toBe(true);
        expect(data.url).toBe(`https://www.medellintransportes.com/reservas/confirmar/${data.codigo}`);
        expect(data.vehiculo).toBe('Auto 1 - 3');
        expect(data.totalEfectivo).toBe(140_000);
        expect(data.totalTarjeta).toBeCloseTo(140_000 * 1.06);

        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.origen).toBe('whatsapp_bot');
        expect(created.estado).toBe('PENDING_PAYMENT');
        expect(created.emailCliente).toBe('yecabusa23@gmail.com');
        expect(created.datos.lugarRecogida).toBe('Hotel Belisario, El Poblado');
        expect(created.datos.trasladoDestino).toBe('Guatapé');
        expect(created.notas).toBe('3 maletas');
        expect(created.municipio).toBe('MEDELLIN');

        const { sendPendientePagoEmail } = await import('@/lib/email-service');
        expect(sendPendientePagoEmail).toHaveBeenCalledTimes(1);
        expect((sendPendientePagoEmail as any).mock.calls[0][1]).toBe('ES');
    });

    it('si el correo falla, la reserva igual se crea', async () => {
        const { sendPendientePagoEmail } = await import('@/lib/email-service');
        (sendPendientePagoEmail as any).mockRejectedValueOnce(new Error('SMTP caído'));
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2 }));
        expect(res.status).toBe(200);
        expect((await res.json()).success).toBe(true);
    });

    it('aeropuerto: exige aeropuerto y tipo', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioAeropuerto);
        const r1 = await POST(req({ ...cliente, servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '23:00', numeroPasajeros: 5 }));
        expect((await r1.json()).status).toBe('falta_aeropuerto');
        const r2 = await POST(req({ ...cliente, servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '23:00', numeroPasajeros: 5, aeropuertoNombre: 'JOSE_MARIA_CORDOVA' }));
        expect((await r2.json()).status).toBe('falta_aeropuerto_tipo');
    });

    it('aeropuerto JMC de noche con póster: base + recargo + póster (caso de prueba del documento)', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioAeropuerto);
        const res = await POST(req({
            ...cliente, servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '23:00', numeroPasajeros: 5,
            aeropuertoNombre: 'JOSE_MARIA_CORDOVA', aeropuertoTipo: 'DESDE', numeroVuelo: 'AB193',
            trasladoDestino: 'Hotel Belisario, El Poblado, Medellín', notas: '6 maletas',
            datosDinamicos: { Posterairport: true },
        }));
        const data = await res.json();
        expect(res.status).toBe(200);
        expect(data.vehiculo).toBe('Van 5 - 8');
        expect(data.desglose).toMatchObject({ precioBase: 220_000, adicionales: 15_000, recargoNocturno: 20_000 });
        expect(data.totalEfectivo).toBe(255_000);
        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.aeropuertoNombre).toBe('JOSE_MARIA_CORDOVA');
        expect(created.datos).toMatchObject({ aeropuertoTipo: 'DESDE', numeroVuelo: 'AB193', Posterairport: true });
    });

    it('aeropuerto Olaya Herrera usa su precio alterno', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioAeropuerto);
        const res = await POST(req({
            ...cliente, servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '10:00', numeroPasajeros: 2,
            aeropuertoNombre: 'OLAYA_HERRERA', aeropuertoTipo: 'HACIA', lugarRecogida: 'Laureles',
        }));
        const data = await res.json();
        expect(data.totalEfectivo).toBe(100_000);
    });

    it('tour por persona: sin vehículo, precio por tramo × personas y hora por defecto', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioPorPersona);
        const res = await POST(req({ ...cliente, servicioId: 'svc-comuna13', fecha: FUTURA, numeroPasajeros: 4 }));
        const data = await res.json();
        expect(res.status).toBe(200);
        expect(data.totalEfectivo).toBe(1_000_000);
        expect(data.vehiculo).toBeNull();
        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.vehiculoId).toBeNull();
        expect(created.hora).toBe('08:00');
        expect(created.municipio).toBeNull();
    });

    it('por horas: mínimo 4 horas y multiplica el precio', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioPorHoras);
        const r1 = await POST(req({ ...cliente, servicioId: 'svc-horas', fecha: FUTURA, hora: '09:00', numeroPasajeros: 2, cantidadHoras: 2 }));
        expect((await r1.json()).status).toBe('falta_horas');
        const r2 = await POST(req({ ...cliente, servicioId: 'svc-horas', fecha: FUTURA, hora: '09:00', numeroPasajeros: 2, cantidadHoras: 5 }));
        expect((await r2.json()).totalEfectivo).toBe(325_000);
    });

    it('municipio de recogida con tarifa configurada suma el recargo; sin tarifa avisa', async () => {
        const r1 = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, municipioNombre: 'rionegro' }));
        const d1 = await r1.json();
        expect(d1.totalEfectivo).toBe(180_000);
        expect(prisma.reserva.create.mock.calls[0][0].data).toMatchObject({ municipio: 'OTRO', municipioConfigId: 'mc-rionegro', otroMunicipio: 'Rionegro' });

        const r2 = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, municipioNombre: 'Cartagena' }));
        expect((await r2.json()).status).toBe('municipio_no_configurado');
    });

    it('traslado municipal: no crea reserva y devuelve el enlace del formulario', async () => {
        prisma.servicio.findFirst.mockResolvedValue({ ...servicioTraslado, esMunicipal: true });
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2 }));
        const data = await res.json();
        expect(data.status).toBe('municipal');
        expect(prisma.reserva.create).not.toHaveBeenCalled();
    });

    it('responde con el nombre en inglés cuando idioma es EN', async () => {
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, idioma: 'EN' }));
        expect((await res.json()).servicio).toBe('Guatapé Transfer');
    });

    it('soloConsultar: devuelve valores sin crear la reserva ni pedir contacto', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioAeropuerto);
        const res = await POST(req({ servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '23:00', numeroPasajeros: 2,
            aeropuertoNombre: 'JOSE_MARIA_CORDOVA', aeropuertoTipo: 'DESDE', soloConsultar: true }));
        const d = await res.json();
        expect(res.status).toBe(200);
        expect(d.consulta).toBe(true);
        expect(d.totalEfectivo).toBe(160_000);
        expect(d.totalTarjeta).toBe(169_600);
        expect(d.anticipoBold).toBe(48_000 + 2_880);
        expect(d.saldoAlLlegar).toBe(112_000);
        expect(prisma.reserva.create).not.toHaveBeenCalled();
    });

    it('efectivo: reserva confirmada, sin recargo del 6 %, correo de confirmación y calendario', async () => {
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, formaPago: 'EFECTIVO', documento: 'CC 123', factura: 'No' }));
        const d = await res.json();
        expect(d.estadoReserva).toBe('CONFIRMADA');
        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.estado).toBe('CONFIRMED_UNASSIGNED');
        expect(created.metodoPago).toBe('EFECTIVO');
        expect(created.comisionBold).toBe(0);
        expect(created.precioTotal).toBe(140_000);
        expect(created.notas).toContain('PAGO EN EFECTIVO');
        expect(created.notas).toContain('Documento: CC 123');
        const { sendReservaConfirmadaEmail, sendPendientePagoEmail } = await import('@/lib/email-service');
        expect(sendReservaConfirmadaEmail).toHaveBeenCalledTimes(1);
        expect(sendPendientePagoEmail).not.toHaveBeenCalled();
    });

    it('transferencia: queda pendiente, sin recargo y marcada para verificar', async () => {
        await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, formaPago: 'TRANSFERENCIA' }));
        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.estado).toBe('PENDING_PAYMENT');
        expect(created.comisionBold).toBe(0);
        expect(created.precioTotal).toBe(140_000);
        expect(created.notas).toContain('TRANSFERENCIA POR VERIFICAR');
        expect(created.datos.pago.modalidad).toBe('TRANSFERENCIA_POR_VERIFICAR');
        // Pago total: al verificarlo no queda saldo por cobrar.
        expect(created.datos.pago.saldoPorCobrar).toBe(0);
        expect(created.datos.pago.montoEsperado).toBe(140_000);
    });

    it('transferencia con anticipo del 30 %: transfiere el 30 % sin recargo y el saldo queda al llegar', async () => {
        const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, formaPago: 'TRANSFERENCIA', anticipo: true }));
        const d = await res.json();
        expect(d.anticipo).toBe(true);
        expect(d.montoATransferir).toBe(42_000);
        expect(d.saldoTrasTransferencia).toBe(98_000);
        expect(d.anticipoTransferencia).toBe(42_000);
        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.estado).toBe('PENDING_PAYMENT');
        expect(created.comisionBold).toBe(0);
        expect(created.precioTotal).toBe(140_000);
        expect(created.notas).toContain('ANTICIPO 30 % POR TRANSFERENCIA');
        expect(created.notas).toContain('SALDO por cobrar al llegar: $98.000');
        expect(created.datos.pago).toMatchObject({ modalidad: 'TRANSFERENCIA_ANTICIPO_POR_VERIFICAR', montoEsperado: 42_000, saldoPorCobrar: 98_000 });
    });

    it('el anticipo solo cambia algo en transferencia', async () => {
        await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, formaPago: 'EFECTIVO', anticipo: true }));
        const created = prisma.reserva.create.mock.calls[0][0].data;
        expect(created.datos.pago.modalidad).toBe('EFECTIVO_DIA_SERVICIO');
    });

    it('silla para niños y descuento de ida y regreso al aeropuerto', async () => {
        prisma.servicio.findFirst.mockResolvedValue(servicioAeropuerto);
        const res = await POST(req({ ...cliente, servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '10:00', numeroPasajeros: 2,
            aeropuertoNombre: 'JOSE_MARIA_CORDOVA', aeropuertoTipo: 'HACIA', lugarRecogida: 'Hotel', sillasNinos: 1, descuentoIdaRegreso: true }));
        const d = await res.json();
        expect(d.desglose.sillasNinos).toBe(70_000);
        expect(d.desglose.descuentoIdaRegreso).toBe(21_000);
        expect(d.totalEfectivo).toBe(189_000);
        prisma.servicio.findFirst.mockResolvedValue(servicioTraslado);
        const r2 = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, descuentoIdaRegreso: true }));
        expect((await r2.json()).status).toBe('descuento_no_aplica');
    });
    describe('aeropuerto con origen o destino fuera de Medellín', () => {
        const municipal = (id: string, es: string, auto: number, van: number) => ({
            ...base, id, esMunicipal: true, esTraslado: false, nombre: { es, en: es },
            vehiculosPermitidos: [{ ...VEHICULOS[0], precio: auto }, { ...VEHICULOS[1], precio: van }],
        });
        const aeropuerto = {
            servicioId: 'svc-aeropuerto', fecha: FUTURA, hora: '10:00', numeroPasajeros: 2,
            aeropuertoNombre: 'JOSE_MARIA_CORDOVA', aeropuertoTipo: 'DESDE', exigirMunicipio: true, soloConsultar: true,
        };
        const consultar = async (extra: object) => (await POST(req({ ...aeropuerto, ...extra }))).json();

        beforeEach(() => {
            prisma.servicio.findFirst.mockResolvedValue(servicioAeropuerto);
            prisma.municipioConfig.findMany.mockResolvedValue([
                { id: 'mc-med', nombreES: 'Medellín', nombreEN: 'Medellin', recargo: 0 },
                { id: 'mc-env', nombreES: 'Envigado', nombreEN: 'Envigado', recargo: 15_000 },
                { id: 'mc-gua', nombreES: 'Guatapé', nombreEN: 'Guatapé', recargo: 0 },
                { id: 'mc-rio', nombreES: 'Rionegro', nombreEN: 'Rionegro', recargo: 0 },
            ]);
            prisma.servicio.findMany.mockResolvedValue([
                municipal('m-ceja', 'La Ceja ', 168_000, 336_000),
                municipal('m-rio', 'Rionegro', 174_000, 348_000),
                municipal('m-sop', 'Sopetrán', 999_000, 999_000),
                { ...servicioTraslado, id: 't-sop', nombre: { es: 'Traslado Sopetrán ( solo ida )', en: '' }, vehiculosPermitidos: [{ ...VEHICULOS[0], precio: 300_000 }] },
                { ...servicioTraslado, id: 't-gua', nombre: { es: 'Traslado Guatapé ( solo ida )', en: '' } },
                { ...servicioTraslado, id: 't-per', nombre: { es: 'Traslado Pereira', en: '' } },
            ]);
        });

        it('sin municipio lo pide en vez de asumir Medellín; el agente anterior (sin exigirMunicipio) sigue igual', async () => {
            expect((await consultar({})).status).toBe('falta_municipio');
            expect((await consultar({ exigirMunicipio: undefined })).totalEfectivo).toBe(140_000);
        });

        it('Medellín y el área metropolitana siguen igual y el desglose dice el municipio', async () => {
            const med = await consultar({ municipioNombre: 'Medellín' });
            expect(med.totalEfectivo).toBe(140_000);
            expect(med.desglose.municipio).toBe('Medellín');
            const env = await consultar({ municipioNombre: 'envigado' });
            expect(env.totalEfectivo).toBe(155_000);
            expect(env.desglose).toMatchObject({ municipio: 'Envigado', recargoMunicipio: 15_000 });
        });

        it('Guatapé no se cotiza con la tarifa de aeropuerto: remite al traslado solo ida', async () => {
            const d = await consultar({ municipioNombre: 'guatape' });
            expect(d).toMatchObject({ success: false, status: 'usar_traslado_guatape', servicioIdSugerido: 't-gua' });
        });

        it('otro municipio: tarifa solo ida + aeropuerto del mismo vehículo, con las dos partes', async () => {
            const ceja = await consultar({ municipioNombre: 'La Ceja' });
            expect(ceja.totalEfectivo).toBe(168_000 + 140_000);
            expect(ceja.desglose).toMatchObject({ municipio: 'La Ceja', tarifaSoloIdaMunicipio: 168_000, recargoAeropuerto: 140_000 });
            const van = await consultar({ municipioNombre: 'Rionegro', numeroPasajeros: 4 });
            expect(van.vehiculo).toBe('Van 5 - 8');
            expect(van.totalEfectivo).toBe(348_000 + 220_000);
            // Prefiere el "Traslado Sopetrán (solo ida)" sobre el servicio municipal.
            expect((await consultar({ municipioNombre: 'sopetran' })).totalEfectivo).toBe(300_000 + 140_000);
        });

        it('al reservar guarda el municipio y la suma completa', async () => {
            await POST(req({ ...cliente, ...aeropuerto, soloConsultar: false, formaPago: 'EFECTIVO', municipioNombre: 'La Ceja' }));
            expect(prisma.reserva.create.mock.calls[0][0].data).toMatchObject({
                municipio: 'OTRO', otroMunicipio: 'La Ceja', municipioConfigId: null,
                precioBase: 140_000, tarifaMunicipio: 168_000, precioTotal: 308_000,
            });
        });

        it('Olaya, destinos sin tarifa solo ida y grupos sin vehículo en común no reciben un precio inventado', async () => {
            expect((await consultar({ municipioNombre: 'La Ceja', aeropuertoNombre: 'OLAYA_HERRERA' })).status).toBe('municipio_por_confirmar');
            expect((await consultar({ municipioNombre: 'Pereira' })).status).toBe('municipio_no_configurado');
            prisma.servicio.findFirst.mockResolvedValue({ ...servicioAeropuerto, vehiculosPermitidos: [...VEHICULOS, { vehiculoId: 'veh-bus', precio: 700_000, vehiculo: { nombre: 'Bus', capacidadMaxima: 40 } }] });
            expect((await consultar({ municipioNombre: 'La Ceja', numeroPasajeros: 30 })).status).toBe('sin_vehiculo');
        });
    });

    describe('huésped referido por un aliado', () => {
        it('queda a nombre del aliado y cobra el precio del aliado + su comisión', async () => {
            prisma.servicioAliado.findUnique.mockResolvedValue({
                activo: true, sobrescribirRecargoNocturno: false,
                preciosVehiculos: [{
                    vehiculoId: 'veh-auto', precioBase: 150_000, precioBaseOlaya: null,
                    tipoComision: 'PORCENTAJE', comisionValor: 10, tipoComisionOlaya: null, comisionValorOlaya: null,
                    vehiculo: VEHICULOS[0].vehiculo,
                }],
            });
            const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2,
                formaPago: 'EFECTIVO', aliado: 'vengo de parte de Amoblados Velázquez' }));
            const d = await res.json();
            expect(d.success).toBe(true);
            expect(d.aliado).toBe('AMOBLADOS VELASQUEZ');
            expect(d.precioDelAliado).toBe(true);
            expect(d.desglose.precioBase).toBe(150_000);
            expect(d.desglose.comisionAliado).toBe(15_000);
            expect(d.totalEfectivo).toBe(165_000);
            const created = prisma.reserva.create.mock.calls[0][0].data;
            expect(created).toMatchObject({ aliadoId: 'al-amoblados', esReservaAliado: true, comisionAliado: 15_000, precioTotal: 165_000 });
            expect(created.notas).toContain('Referido por AMOBLADOS VELASQUEZ');
            const { sendReservaConfirmadaEmail } = await import('@/lib/email-service');
            expect(sendReservaConfirmadaEmail).toHaveBeenCalledWith(expect.anything(), 'ES', 'amoblados@test.com');
        });

        it('sin precios propios del aliado usa el precio directo y sigue a su nombre', async () => {
            const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, aliado: '982705' }));
            const d = await res.json();
            expect(d.precioDelAliado).toBe(false);
            expect(d.totalEfectivo).toBe(140_000);
            expect(prisma.reserva.create.mock.calls[0][0].data).toMatchObject({ aliadoId: 'al-amoblados', comisionAliado: 0 });
        });

        it('tour por persona: +10 % para airbnb, igual que su página', async () => {
            prisma.servicio.findFirst.mockResolvedValue(servicioPorPersona);
            const res = await POST(req({ ...cliente, servicioId: 'svc-comuna13', fecha: FUTURA, numeroPasajeros: 2, aliado: 'Housy Host' }));
            const d = await res.json();
            expect(d.desglose.precioBase).toBe(540_000);
            expect(d.desglose.comisionAliado).toBe(54_000);
            expect(d.totalEfectivo).toBe(594_000);
        });

        it('respeta "solo tarjeta" del aliado (Housy)', async () => {
            const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, aliado: 'Housy', formaPago: 'EFECTIVO' }));
            expect((await res.json()).status).toBe('aliado_solo_tarjeta');
            expect(prisma.reserva.create).not.toHaveBeenCalled();
        });

        it('aliado desconocido: no crea la reserva y lo avisa', async () => {
            const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: FUTURA, hora: '07:00', numeroPasajeros: 2, aliado: 'Hotel Intercontinental' }));
            expect((await res.json()).status).toBe('aliado_no_encontrado');
            expect(prisma.reserva.create).not.toHaveBeenCalled();
        });
    });

    describe('plazo de los tours (hasta las 8 p. m. del día anterior)', () => {
        it('no agenda un tour para hoy y dice la fecha más próxima', async () => {
            prisma.servicio.findFirst.mockResolvedValue(servicioTourPrivado);
            const res = await POST(req({ ...cliente, servicioId: 'svc-jardin', fecha: diaBogota(0), hora: '07:00', numeroPasajeros: 2, soloConsultar: true }));
            const d = await res.json();
            expect(d.status).toBe('tour_fuera_de_plazo');
            expect(d.primeraFechaDisponible > diaBogota(0)).toBe(true);
        });

        it('agenda un tour para pasado mañana a cualquier hora', async () => {
            prisma.servicio.findFirst.mockResolvedValue(servicioTourPrivado);
            const res = await POST(req({ ...cliente, servicioId: 'svc-jardin', fecha: diaBogota(2), hora: '07:00', numeroPasajeros: 2 }));
            expect((await res.json()).success).toBe(true);
        });

        it('los traslados no tienen ese plazo', async () => {
            const res = await POST(req({ ...cliente, servicioId: 'svc-guatape', fecha: diaBogota(0), hora: '23:00', numeroPasajeros: 2 }));
            expect((await res.json()).success).toBe(true);
        });
    });
});
