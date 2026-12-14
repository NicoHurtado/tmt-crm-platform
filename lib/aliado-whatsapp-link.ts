// lib/aliado-whatsapp-link.ts
//
// Link de WhatsApp que cada aliado comparte con sus huéspedes: abre el chat de la empresa
// con un mensaje ya escrito que dice de parte de qué aliado vienen. El agente de WhatsApp
// reconoce al aliado por ese nombre (lib/aliado-match.ts) y la reserva queda a su nombre.

/** Número de WhatsApp de la empresa, en formato internacional sin "+" ni espacios. */
export const WHATSAPP_EMPRESA = '573175177409';

const CONECTORES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'en']);

/**
 * Nombre del aliado tal como lo escribiría el huésped. Muchos aliados están registrados en
 * mayúsculas ("AMOBLADOS VELASQUEZ"), que en el mensaje se lee como un grito: esos pasan a
 * "Amoblados Velasquez". Un nombre que ya trae minúsculas se respeta tal cual.
 */
export function nombreParaMensaje(nombreAliado: string): string {
    const nombre = nombreAliado.trim().replace(/\s+/g, ' ');
    if (nombre !== nombre.toUpperCase()) return nombre;
    return nombre
        .toLowerCase()
        .split(' ')
        .map((w, i) => (i > 0 && CONECTORES.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
}

/** "Hola, soy huésped de Amoblados Velásquez y estoy interesad@ en el transporte" */
export function mensajeWhatsAppAliado(nombreAliado: string): string {
    return `Hola, soy huésped de ${nombreParaMensaje(nombreAliado)} y estoy interesad@ en el transporte`;
}

/** https://wa.me/573175177409?text=Hola%2C%20soy%20hu%C3%A9sped%20de%20… */
export function linkWhatsAppAliado(nombreAliado: string): string {
    return `https://wa.me/${WHATSAPP_EMPRESA}?text=${encodeURIComponent(mensajeWhatsAppAliado(nombreAliado))}`;
}
