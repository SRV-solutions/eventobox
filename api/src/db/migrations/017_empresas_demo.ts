import type { Migration } from '../migrate';
import { sql } from '../migrate';

/**
 * Empresas DEMO (para probar la app): nunca se les cobra, no se facturan en ARCA, no reciben mails de
 * cobros y no cuentan en las métricas de ingresos del Panel SRV.
 */
const empresasDemo: Migration = {
  name: '017_empresas_demo',
  up: async (t) => {
    await sql(`ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "isDemo" boolean NOT NULL DEFAULT false;`, t);
  },
};

export default empresasDemo;
