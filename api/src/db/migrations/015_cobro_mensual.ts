import type { Migration } from '../migrate';
import { sql } from '../migrate';

/**
 * Cobro mensual por transferencia:
 * - El día 5 se arma el cargo del mes de cada empresa (Payment con método `transfer`, pendiente) y se
 *   factura en ARCA antes del cobro. Un solo cargo por empresa y mes (índice único).
 * - `dueDate`: vencimiento del cargo (se imprime como "Vto. para el pago" en la factura).
 * - "PlatformSetting": configuración de SRV que se edita desde el Panel SRV (alias para transferir…).
 */
const cobroMensual: Migration = {
  name: '015_cobro_mensual',
  up: async (t) => {
    await sql(
      `DO $$ DECLARE c record; BEGIN
         FOR c IN SELECT conname FROM pg_constraint
                   WHERE conrelid = '"Payment"'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%method%'
         LOOP EXECUTE format('ALTER TABLE "Payment" DROP CONSTRAINT %I', c.conname); END LOOP;
       END $$;
       ALTER TABLE "Payment" ADD CONSTRAINT "Payment_method_check" CHECK (method IN ('mercadopago','manual','transfer'));
       ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "dueDate" date;
       CREATE UNIQUE INDEX IF NOT EXISTS "Payment_monthly_charge_uq" ON "Payment" ("companyId", period) WHERE method = 'transfer';

       ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "paymentDueDate" date;

       CREATE TABLE IF NOT EXISTS "PlatformSetting" (
         key varchar(60) PRIMARY KEY,
         value jsonb NOT NULL,
         "updatedBy" integer REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL,
         "updatedAt" timestamptz NOT NULL DEFAULT now()
       );`,
      t,
    );
  },
};

export default cobroMensual;
