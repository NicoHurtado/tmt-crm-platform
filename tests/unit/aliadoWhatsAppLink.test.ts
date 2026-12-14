import { describe, it, expect } from 'vitest'
import { linkWhatsAppAliado, mensajeWhatsAppAliado, nombreParaMensaje } from '@/lib/aliado-whatsapp-link'
import { buscarAliado } from '@/lib/aliado-match'

describe('link de WhatsApp por aliado', () => {
    it('arma el mensaje con el nombre del aliado', () => {
        expect(mensajeWhatsAppAliado('  Amoblados   Velásquez ')).toBe(
            'Hola, soy huésped de Amoblados Velásquez y estoy interesad@ en el transporte',
        )
    })

    it('pasa los nombres en mayúsculas a formato de nombre propio', () => {
        expect(nombreParaMensaje('AMOBLADOS VELASQUEZ')).toBe('Amoblados Velasquez')
        expect(nombreParaMensaje('HOTEL DE LA 70')).toBe('Hotel de la 70')
        expect(nombreParaMensaje('CLICKBNB Stays')).toBe('CLICKBNB Stays')
        expect(nombreParaMensaje('Housy Host')).toBe('Housy Host')
    })

    it('codifica el mensaje en el link de wa.me', () => {
        expect(linkWhatsAppAliado('Amoblados Velásquez')).toBe(
            'https://wa.me/573175177409?text=Hola%2C%20soy%20hu%C3%A9sped%20de%20Amoblados%20Vel%C3%A1squez%20y%20estoy%20interesad%40%20en%20el%20transporte',
        )
    })

    it('el link se decodifica de vuelta al mensaje original', () => {
        const nombre = 'Hotel & Spa "La 70" #2'
        const url = new URL(linkWhatsAppAliado(nombre))
        expect(url.searchParams.get('text')).toBe(mensajeWhatsAppAliado(nombre))
    })

    it('el agente de WhatsApp reconoce al aliado con el mensaje generado', () => {
        const aliados = [
            { id: '1', nombre: 'AMOBLADOS VELASQUEZ', codigo: '111111' },
            { id: '2', nombre: 'HOUSY HOST', codigo: '697025' },
            { id: '3', nombre: 'Hotel Poblado Plaza', codigo: '333333' },
        ]
        for (const aliado of aliados) {
            const r = buscarAliado(mensajeWhatsAppAliado(aliado.nombre), aliados)
            expect(r.estado).toBe('encontrado')
            if (r.estado === 'encontrado') expect(r.aliado.id).toBe(aliado.id)
        }
    })
})
