import { env } from '../../config/env';
import type { Migration } from '../migrate';
import { sql } from '../migrate';

/**
 * Planos → Documentos:
 * - Un documento puede ser de una orden puntual (además de su evento).
 * - Documentos confidenciales: los ven el administrador, quien los subió y los roles con el permiso
 *   "Documentos confidenciales" (lo tiene el Administrador; al resto de los roles se lo da él).
 */
const documentos: Migration = {
  name: '014_documentos',
  up: async (t) => {
    const admin = Number(env.adminRoleId);
    await sql(
      `ALTER TABLE "Blueprint"
         ADD COLUMN IF NOT EXISTS "serviceOrderId" integer REFERENCES "ServiceOrder"(id) ON UPDATE CASCADE ON DELETE SET NULL,
         ADD COLUMN IF NOT EXISTS confidential boolean NOT NULL DEFAULT false;
       CREATE INDEX IF NOT EXISTS "Blueprint_order_idx" ON "Blueprint" ("serviceOrderId");

       INSERT INTO "Permission" (entity, action)
       SELECT 'confidentialDocs', 'read'
       WHERE NOT EXISTS (SELECT 1 FROM "Permission" WHERE entity = 'confidentialDocs' AND action = 'read');

       INSERT INTO "RolePermission" ("roleId", "permissionId")
       SELECT ${admin}, p.id FROM "Permission" p
       WHERE p.entity = 'confidentialDocs'
         AND NOT EXISTS (SELECT 1 FROM "RolePermission" rp WHERE rp."roleId" = ${admin} AND rp."permissionId" = p.id);`,
      t,
    );
  },
};

export default documentos;
