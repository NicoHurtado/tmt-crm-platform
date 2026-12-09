import { prisma } from '@/lib/prisma';
import { notFound, redirect } from 'next/navigation';
import { generateBoldHash, boldConfig } from '@/lib/bold';
import { getConfiguracion } from '@/types/servicio-config';
import { validateDynamicFieldsSafe } from '@/types/dynamic-fields';
import { getDatos } from '@/types/reserva-datos';
import { ConfirmarReservaClient, type DetalleCotizacion, type ServicioGrupo } from './ConfirmarReservaClient';
import { totalesGrupo } from '@/lib/pago-grupo';
import { calcularAnticipo, orderIdAnticipo } from '@/lib/anticipo';
import type { Metadata } from 'next';

interface Props {
    params: { codigo: string };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    return { title: `Cotización ${params.codigo} | TMT Travel`, robots: { index: false, follow: false } };
}

const NOMBRE_AEROPUERTO: Record<string, string> = {
    JOSE_MARIA_CORDOVA: 'José María Córdova (Rionegro)',
    OLAYA_HERRERA: 'Olaya Herrera (Medellín)',
};

const NOMBRE_MUNICIPIO: Record<string, string> = {
    MEDELLIN: 'Medellín',
    POBLADO: 'El Poblado',
    LAURELES: 'Laureles',
    SABANETA: 'Sabaneta',
    BELLO: 'Bello',
    ITAGUI: 'Itagüí',
    ENVIGADO: 'Envigado',
};

/** Adicionales elegidos (etiquetas legibles) a partir de los datos guardados y la config del servicio. */
function adicionalesElegidos(configuracion: unknown, datos: Record<string, unknown>, en: boolean): string[] {
    const campos = validateDynamicFieldsSafe(getConfiguracion(configuracion).camposCustom);
    const out: string[] = [];
    for (const campo of campos) {
        const valor = datos[campo.clave];
        if (valor === undefined || valor === null || valor === false || valor === '' || valor === 0) continue;
        const etiqueta = (en ? campo.etiqueta.en : campo.etiqueta.es) || campo.etiqueta.es;
        if (campo.tipo === 'SWITCH') out.push(etiqueta);
        else if (campo.tipo === 'COUNTER') out.push(`${etiqueta} × ${Number(valor)}`);
        else out.push(`${etiqueta}: ${String(valor)}`);
    }
    return out;
}

/** Detalle legible de una reserva (formulario ya lleno). */
function detalleDe(reserva: any, en: boolean): DetalleCotizacion {
    const datos = getDatos(reserva.datos) as Record<string, unknown>;
    const aeropuerto = (reserva.aeropuertoNombre ?? datos.aeropuertoNombre) as string | undefined;
    const municipioTexto = reserva.otroMunicipio
        || (reserva.municipio && reserva.municipio !== 'OTRO' ? NOMBRE_MUNICIPIO[reserva.municipio] : null);
    return {
        aeropuertoTipo: (datos.aeropuertoTipo as 'DESDE' | 'HACIA' | undefined) ?? null,
        aeropuerto: aeropuerto ? NOMBRE_AEROPUERTO[aeropuerto] ?? aeropuerto : null,
        numeroVuelo: (datos.numeroVuelo as string | undefined) ?? null,
        lugarRecogida: (datos.lugarRecogida as string | undefined) ?? null,
        trasladoDestino: (datos.trasladoDestino as string | undefined) ?? null,
        municipio: municipioTexto,
        cantidadHoras: datos.cantidadHoras != null ? Number(datos.cantidadHoras) : null,
        adicionales: adicionalesElegidos(reserva.servicio?.configuracion, datos, en),
        notas: reserva.notas,
        email: reserva.emailCliente,
        whatsapp: reserva.whatsappCliente,
        precioBase: Number(reserva.precioBase),
        precioAdicionales: Number(reserva.precioAdicionales),
        recargoNocturno: Number(reserva.recargoNocturno),
        tarifaMunicipio: Number(reserva.tarifaMunicipio),
        comisionBold: Number(reserva.comisionBold ?? 0),
        vigencia: `${new Date().getFullYear()}-12-31`,
    };
}

/** Varios servicios del agente de WhatsApp con un solo pago (PED…): total o 30 % de anticipo. */
async function PaginaGrupo({ codigo }: { codigo: string }) {
    const pedido = await prisma.pedido.findUnique({
        where: { codigo },
        include: {
            reservas: { include: { servicio: true, vehiculo: true }, orderBy: [{ fecha: 'asc' }, { hora: 'asc' }] },
        },
    });
    // Los pedidos del carrito web y del backoffice tienen su propia página (/tracking).
    if (!pedido || pedido.reservas.length === 0) notFound();
    if (pedido.reservas.some((r) => r.origen !== 'whatsapp_bot')) redirect(`/tracking/${codigo}`);

    const idioma = (pedido.idioma as 'ES' | 'EN') ?? 'ES';
    const en = idioma === 'EN';
    const t = totalesGrupo(pedido.reservas);
    const nombreDe = (r: any) => (r.servicio?.nombre as { es: string; en: string } | null)?.[en ? 'en' : 'es'] ?? '';
    // Solo se cobra si TODAS siguen pendientes; si el equipo canceló o cambió alguna, el total ya no sirve.
    const pendiente = pedido.estadoPago === 'PENDIENTE' && pedido.reservas.every((r) => r.estado === 'PENDING_PAYMENT');
    const estado = pendiente
        ? 'PENDING_PAYMENT'
        : pedido.estadoPago === 'APROBADO' ? 'CONFIRMED_UNASSIGNED'
            : pedido.reservas.every((r) => r.estado === 'CANCELLED') ? 'CANCELLED' : 'PAYMENT_FAILED';

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.medellintransportes.com';
    const publicKey = boldConfig.publicKey || boldConfig.publicKeyClient;
    const cobro = (orderId: string, amount: number) => ({
        publicKey: publicKey!,
        orderId,
        amount,
        currency: 'COP',
        integrity: generateBoldHash(orderId, amount, 'COP'),
        redirectionUrl: `${appUrl}/payment/result`,
    });
    const cobrar = pendiente && !!publicKey;
    const primera = pedido.reservas[0];
    const servicios: ServicioGrupo[] = pedido.reservas.map((r) => ({
        codigo: r.codigo,
        servicio: nombreDe(r),
        fecha: r.fecha.toISOString().split('T')[0],
        hora: r.hora,
        numeroPasajeros: r.numeroPasajeros,
        vehiculo: r.vehiculo?.nombre ?? null,
        valor: Math.round(Number(r.precioTotal)) - Math.round(Number(r.comisionBold ?? 0)),
        detalle: detalleDe(r, en),
    }));

    return (
        <ConfirmarReservaClient
            reserva={{
                codigo: pedido.codigo,
                nombreCliente: pedido.nombreCliente,
                servicio: en ? `${servicios.length} services` : `${servicios.length} servicios`,
                fecha: servicios[0].fecha,
                hora: servicios[0].hora,
                numeroPasajeros: primera.numeroPasajeros,
                precioConTarjeta: t.precioTotal,
                precioEfectivo: t.subtotal,
                estado,
                idioma,
                vehiculo: null,
                soloPagoTarjeta: true,
            }}
            boldData={cobrar ? cobro(pedido.codigo, t.precioTotal) : null}
            detalle={{
                ...servicios[0].detalle,
                precioBase: t.subtotal,
                precioAdicionales: 0,
                recargoNocturno: 0,
                tarifaMunicipio: 0,
                comisionBold: t.comisionBold,
            }}
            anticipo={cobrar && t.anticipoCobro > 0
                ? { boldData: cobro(orderIdAnticipo(pedido.codigo), t.anticipoCobro), anticipoCobro: t.anticipoCobro, saldo: t.saldo }
                : null}
            servicios={servicios}
        />
    );
}

export default async function ConfirmarReservaPage({ params }: Props) {
    const reserva = await prisma.reserva.findUnique({
        where: { codigo: params.codigo },
        include: { servicio: true, vehiculo: true, pedido: { select: { codigo: true } }, aliado: { select: { soloPagoTarjeta: true, soloPagoEfectivo: true } } },
    });

    if (!reserva) {
        if (params.codigo.startsWith('PED')) return <PaginaGrupo codigo={params.codigo} />;
        notFound();
    }

    // Servicio de un paquete: se paga con el paquete (el correo de cada reserva trae este enlace).
    if (reserva.pedido && reserva.origen === 'whatsapp_bot') redirect(`/reservas/confirmar/${reserva.pedido.codigo}`);

    const idioma = (reserva.idioma as 'ES' | 'EN') ?? 'ES';
    const en = idioma === 'EN';

    // CR-01: State guard — non-PENDING_PAYMENT reservations skip Bold entirely
    if (reserva.estado !== 'PENDING_PAYMENT') {
        return (
            <ConfirmarReservaClient
                reserva={{
                    codigo: reserva.codigo,
                    nombreCliente: reserva.nombreCliente,
                    servicio: '',
                    fecha: '',
                    hora: '',
                    numeroPasajeros: 0,
                    precioConTarjeta: 0,
                    precioEfectivo: 0,
                    estado: reserva.estado,
                    idioma,
                    vehiculo: null,
                }}
                boldData={null}
            />
        );
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.medellintransportes.com';

    // CR-02: Bold public key validation — degrade gracefully if key is missing
    const boldPublicKey = boldConfig.publicKey || boldConfig.publicKeyClient;
    const boldHash = boldPublicKey
        ? generateBoldHash(reserva.codigo, Math.round(Number(reserva.precioTotal)), 'COP')
        : '';

    const nombreServicio =
        (reserva.servicio?.nombre as { es: string; en: string } | null)?.[en ? 'en' : 'es'] ?? '';

    const precioSinBold = Number(reserva.precioTotal) - Number(reserva.comisionBold ?? 0);

    // Las cotizaciones del agente de WhatsApp se aseguran con pago en Bold (no se ofrece efectivo).
    const esWhatsApp = reserva.origen === 'whatsapp_bot';

    // Aliado "solo efectivo": no se ofrece Bold.
    const boldDataProp = boldPublicKey && !reserva.aliado?.soloPagoEfectivo
        ? {
              publicKey: boldPublicKey,
              orderId: reserva.codigo,
              amount: Math.round(Number(reserva.precioTotal)),
              currency: 'COP',
              integrity: boldHash,
              // /payment/result confirma el pago al volver de Bold (con reintentos) y muestra el resultado.
              redirectionUrl: `${appUrl}/payment/result`,
          }
        : null;

    // Cotizaciones del agente de WhatsApp: el viajero puede pagar el 30 % de anticipo o el total.
    const infoAnticipo = esWhatsApp && boldDataProp ? calcularAnticipo(Number(reserva.precioTotal), Number(reserva.comisionBold ?? 0)) : null;
    const anticipoProp = infoAnticipo && infoAnticipo.anticipoCobro > 0
        ? {
              boldData: {
                  ...boldDataProp!,
                  orderId: orderIdAnticipo(reserva.codigo),
                  amount: infoAnticipo.anticipoCobro,
                  integrity: generateBoldHash(orderIdAnticipo(reserva.codigo), infoAnticipo.anticipoCobro, 'COP'),
              },
              anticipoCobro: infoAnticipo.anticipoCobro,
              saldo: infoAnticipo.saldo,
          }
        : null;

    const detalle = detalleDe(reserva, en);

    return (
        <ConfirmarReservaClient
            reserva={{
                codigo: reserva.codigo,
                nombreCliente: reserva.nombreCliente,
                servicio: nombreServicio,
                fecha: reserva.fecha.toISOString().split('T')[0],
                hora: reserva.hora,
                numeroPasajeros: reserva.numeroPasajeros,
                precioConTarjeta: Number(reserva.precioTotal),
                precioEfectivo: precioSinBold,
                estado: reserva.estado,
                idioma,
                vehiculo: reserva.vehiculo?.nombre ?? null,
                soloPagoTarjeta: esWhatsApp || !!reserva.aliado?.soloPagoTarjeta,
            }}
            boldData={boldDataProp}
            detalle={detalle}
            anticipo={anticipoProp}
        />
    );
}
