// Aeropuerto con origen o destino fuera de Medellín (decisión de gerencia, 14/12/2026).
//
//  - Área metropolitana: tarifa de aeropuerto + recargo del MunicipioConfig (como siempre).
//  - Guatapé: se cobra solo el "Traslado Guatapé (solo ida)", sin recargo de aeropuerto.
//  - Otros municipios: tarifa solo ida Medellín → municipio + tarifa del aeropuerto José María
//    Córdova para el mismo vehículo.
//
// Antes estos municipios figuraban con recargo $0 en MunicipioConfig y se cobraba la tarifa de
// Medellín (por ejemplo, aeropuerto → Guatapé al precio de aeropuerto → El Poblado).

export function normMunicipio(s: string): string {
    return s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[.,]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const ZONAS_MEDELLIN = new Set(['medellin', 'el poblado', 'poblado', 'laureles', 'laureles / estadio', 'estadio']);

export function esMedellin(nombre: string): boolean {
    return ZONAS_MEDELLIN.has(normMunicipio(nombre));
}

export type ReglaAeropuerto = 'medellin' | 'recargo' | 'traslado_guatape' | 'solo_ida_mas_aeropuerto';

/** Qué regla aplica a un traslado de aeropuerto según el municipio del viajero. */
export function reglaAeropuerto(municipio: string, recargoConfig: number | null): ReglaAeropuerto {
    const n = normMunicipio(municipio);
    if (esMedellin(n)) return 'medellin';
    if (n === 'guatape') return 'traslado_guatape';
    // Envigado, Sabaneta, Itagüí, Bello, La Estrella… tienen su recargo en el backoffice.
    if (recargoConfig != null && recargoConfig > 0) return 'recargo';
    return 'solo_ida_mas_aeropuerto';
}

interface ServicioConNombre {
    nombre: unknown;
    esMunicipal?: boolean | null;
}

const sinArticulo = (s: string) => s.replace(/^(el|la|los|las) /, '');

/** "Traslado Sopetrán ( solo ida )" → "sopetran"; "La Ceja " → "la ceja". null si no es tarifa solo ida. */
function municipioDelServicio(s: ServicioConNombre): string | null {
    const es = (s.nombre as { es?: string } | null)?.es;
    if (!es) return null;
    const n = normMunicipio(es);
    const trasladoSoloIda = /^traslado (.+?) ?\( ?solo ida ?\)$/.exec(n);
    if (trasladoSoloIda) return trasladoSoloIda[1].trim();
    return s.esMunicipal ? n : null;
}

/** Servicio con la tarifa solo ida Medellín → municipio. Prefiere el "Traslado X (solo ida)", que es el que se cotiza por chat. */
export function buscarTarifaSoloIda<T extends ServicioConNombre>(municipio: string, servicios: T[]): T | null {
    const buscado = normMunicipio(municipio);
    const orden = [...servicios].sort((a, b) => Number(!!a.esMunicipal) - Number(!!b.esMunicipal));
    return (
        orden.find((s) => municipioDelServicio(s) === buscado) ??
        orden.find((s) => {
            const m = municipioDelServicio(s);
            return m != null && sinArticulo(m) === sinArticulo(buscado);
        }) ??
        null
    );
}

interface VehiculoConPrecio {
    vehiculoId: string;
    precio: unknown;
    vehiculo: { nombre: string; capacidadMaxima: number; capacidadMinima?: number | null };
}

/** Vehículo más pequeño, con precio en los DOS servicios, que alcanza para los pasajeros. */
export function vehiculoEnComun<T extends VehiculoConPrecio>(aeropuerto: T[], soloIda: T[], pasajeros: number) {
    const opciones = [...aeropuerto].sort((a, b) => a.vehiculo.capacidadMaxima - b.vehiculo.capacidadMaxima);
    for (const a of opciones) {
        if (a.vehiculo.capacidadMaxima < pasajeros) continue;
        const m = soloIda.find((v) => v.vehiculoId === a.vehiculoId);
        if (m && Number(m.precio) > 0 && Number(a.precio) > 0) {
            return { vehiculoId: a.vehiculoId, nombre: a.vehiculo.nombre, tarifaSoloIda: Number(m.precio) };
        }
    }
    return null;
}
