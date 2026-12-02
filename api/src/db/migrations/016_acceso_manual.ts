import type { Migration } from '../migrate';
import { sql } from '../migrate';

/**
 * Desbloqueo manual desde el Panel SRV: la empresa entra hasta `accessUntil` aunque no haya pagado.
 * Es aparte de `paidUntil` para no dar el mes por pago: no registra pagos, no factura ni manda mails.
 */
const accesoManual: Migration = {
  name: '016_acceso_manual',
  up: async (t) => {
    await sql(`ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "accessUntil" date;`, t);
  },
};

export default accesoManual;
