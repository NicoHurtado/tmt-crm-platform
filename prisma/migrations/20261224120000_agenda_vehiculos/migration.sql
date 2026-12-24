-- CreateEnum
CREATE TYPE "VinculacionVehiculo" AS ENUM ('PROPIO', 'AFILIADO');

-- CreateEnum
CREATE TYPE "EstadoBloqueo" AS ENUM ('POR_CONFIRMAR', 'CONFIRMADO', 'MANTENIMIENTO', 'CANCELADO');

-- CreateTable
CREATE TABLE "VehiculoFlota" (
    "id" TEXT NOT NULL,
    "placa" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "capacidad" INTEGER NOT NULL,
    "conductorHabitual" TEXT NOT NULL DEFAULT '',
    "celularConductor" TEXT NOT NULL DEFAULT '',
    "vinculacion" "VinculacionVehiculo" NOT NULL DEFAULT 'PROPIO',
    "notas" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VehiculoFlota_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BloqueoVehiculo" (
    "id" TEXT NOT NULL,
    "vehiculoId" TEXT NOT NULL,
    "estado" "EstadoBloqueo" NOT NULL DEFAULT 'POR_CONFIRMAR',
    "inicio" TIMESTAMP(3) NOT NULL,
    "fin" TIMESTAMP(3) NOT NULL,
    "origen" TEXT NOT NULL DEFAULT 'manual',
    "cliente" TEXT NOT NULL DEFAULT '',
    "celular" TEXT NOT NULL DEFAULT '',
    "recogida" TEXT NOT NULL DEFAULT '',
    "destino" TEXT NOT NULL DEFAULT '',
    "pasajeros" INTEGER NOT NULL DEFAULT 0,
    "valorServicio" DECIMAL(12,2),
    "comision" DECIMAL(12,2),
    "conductorReemplazo" TEXT NOT NULL DEFAULT '',
    "celularReemplazo" TEXT NOT NULL DEFAULT '',
    "notas" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "reservaId" TEXT,
    "reservaCodigo" TEXT,
    "reservaSnapshot" JSONB,
    "motivoLiberacion" TEXT,
    "creadoPor" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BloqueoVehiculo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvioConductor" (
    "id" TEXT NOT NULL,
    "bloqueoId" TEXT NOT NULL,
    "usuario" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "medio" TEXT NOT NULL DEFAULT 'conductor',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvioConductor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComprobanteTransferencia" (
    "id" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "codigos" TEXT[],
    "monto" DECIMAL(12,2) NOT NULL,
    "fechaPago" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComprobanteTransferencia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VehiculoFlota_placa_key" ON "VehiculoFlota"("placa");

-- CreateIndex
CREATE INDEX "BloqueoVehiculo_vehiculoId_inicio_fin_idx" ON "BloqueoVehiculo"("vehiculoId", "inicio", "fin");

-- CreateIndex
CREATE INDEX "BloqueoVehiculo_inicio_idx" ON "BloqueoVehiculo"("inicio");

-- CreateIndex
CREATE INDEX "BloqueoVehiculo_reservaId_idx" ON "BloqueoVehiculo"("reservaId");

-- CreateIndex
CREATE INDEX "EnvioConductor_bloqueoId_idx" ON "EnvioConductor"("bloqueoId");

-- CreateIndex
CREATE UNIQUE INDEX "ComprobanteTransferencia_numero_key" ON "ComprobanteTransferencia"("numero");

-- AddForeignKey
ALTER TABLE "BloqueoVehiculo" ADD CONSTRAINT "BloqueoVehiculo_vehiculoId_fkey" FOREIGN KEY ("vehiculoId") REFERENCES "VehiculoFlota"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BloqueoVehiculo" ADD CONSTRAINT "BloqueoVehiculo_reservaId_fkey" FOREIGN KEY ("reservaId") REFERENCES "Reserva"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvioConductor" ADD CONSTRAINT "EnvioConductor_bloqueoId_fkey" FOREIGN KEY ("bloqueoId") REFERENCES "BloqueoVehiculo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

