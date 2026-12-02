-- Links corporativos por punto de recogida (ej. estaciones del metro) además de por hora.

-- CreateEnum
CREATE TYPE "ModoCorporativo" AS ENUM ('AEROPUERTO', 'PUNTOS');

-- AlterTable
ALTER TABLE "EventoCorporativo" ADD COLUMN "modo" "ModoCorporativo" NOT NULL DEFAULT 'AEROPUERTO';
ALTER TABLE "HorarioCorporativo" ADD COLUMN "lugar" TEXT NOT NULL DEFAULT '';
ALTER TABLE "TurnoCorporativo" ADD COLUMN "lugar" TEXT NOT NULL DEFAULT '';

-- Varios puntos pueden salir a la misma hora: la llave única pasa a incluir el lugar.
DROP INDEX "HorarioCorporativo_eventoId_hora_key";
CREATE UNIQUE INDEX "HorarioCorporativo_eventoId_lugar_hora_key" ON "HorarioCorporativo"("eventoId", "lugar", "hora");

DROP INDEX "TurnoCorporativo_eventoId_fechaHora_key";
CREATE UNIQUE INDEX "TurnoCorporativo_eventoId_lugar_fechaHora_key" ON "TurnoCorporativo"("eventoId", "lugar", "fechaHora");
