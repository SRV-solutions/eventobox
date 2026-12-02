import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { Company } from '../models';
import { HttpError } from '../utils/http';
import { deleteByUrl, deletePrivateFile } from './storage';

/**
 * Borrar una empresa desde el Panel SRV (la "D" del alta, baja y modificación).
 *
 * Reglas:
 * - No se borra una empresa con facturas emitidas en ARCA o pagos aprobados: son registros fiscales
 *   y contables que hay que conservar. Esas se suspenden.
 * - No se borra la empresa del superadmin que la está borrando (se quedaría sin acceso).
 * - Todo lo demás se borra junto (usuarios, stock, órdenes, eventos, documentos, recibos, fichajes…),
 *   incluidos los archivos guardados. La auditoría se conserva, sin la empresa.
 */

type Counts = Record<'users' | 'items' | 'categories' | 'orders' | 'events' | 'locations' | 'documents' | 'payslips' | 'checkins' | 'payments' | 'issuedInvoices' | 'approvedPayments', number>;

const countRows = async (companyId: number): Promise<Counts> => {
  const [row] = await sequelize.query<Counts>(
    `SELECT
       (SELECT COUNT(*) FROM "User" WHERE "companyId" = :id)::int AS users,
       (SELECT COUNT(*) FROM "Item" WHERE "companyId" = :id)::int AS items,
       (SELECT COUNT(*) FROM "Category" WHERE "companyId" = :id)::int AS categories,
       (SELECT COUNT(*) FROM "ServiceOrder" WHERE "companyId" = :id)::int AS orders,
       (SELECT COUNT(*) FROM "Event" WHERE "companyId" = :id)::int AS events,
       (SELECT COUNT(*) FROM "Location" WHERE "companyId" = :id)::int AS locations,
       (SELECT COUNT(*) FROM "Blueprint" WHERE "companyId" = :id)::int AS documents,
       (SELECT COUNT(*) FROM "Payslip" WHERE "companyId" = :id)::int AS payslips,
       (SELECT COUNT(*) FROM "CheckIn" WHERE "companyId" = :id)::int AS checkins,
       (SELECT COUNT(*) FROM "Payment" WHERE "companyId" = :id)::int AS payments,
       (SELECT COUNT(*) FROM "Invoice" WHERE "companyId" = :id AND status = 'issued')::int AS "issuedInvoices",
       (SELECT COUNT(*) FROM "Payment" WHERE "companyId" = :id AND status = 'approved')::int AS "approvedPayments"`,
    { replacements: { id: companyId }, type: QueryTypes.SELECT },
  );
  return row;
};

/** Qué se borraría y si se puede (para mostrarlo antes de confirmar). */
export const deletionPreview = async (company: Company, requesterCompanyId: number | null) => {
  const counts = await countRows(company.id);
  const blockers: string[] = [];
  if (company.id === requesterCompanyId) blockers.push('Es tu propia empresa: si la borrás, te quedás sin acceso.');
  if (counts.issuedInvoices) blockers.push(`Tiene ${counts.issuedInvoices} ${counts.issuedInvoices === 1 ? 'factura emitida' : 'facturas emitidas'} en ARCA: hay que conservarlas. Suspendela en lugar de borrarla.`);
  if (counts.approvedPayments) blockers.push(`Tiene ${counts.approvedPayments} ${counts.approvedPayments === 1 ? 'pago aprobado' : 'pagos aprobados'}: es historial de cobros. Suspendela en lugar de borrarla.`);
  return { id: company.id, name: company.name, isDemo: company.isDemo, counts, blockers, canDelete: blockers.length === 0 };
};

/** Borra la empresa y todo lo suyo. `confirmName` tiene que coincidir con el nombre (a prueba de clics). */
export const deleteCompany = async (company: Company, opts: { requesterCompanyId: number | null; confirmName: string }) => {
  if (opts.confirmName.trim() !== company.name.trim()) throw new HttpError(400, 'Escribí el nombre exacto de la empresa para confirmar.', { confirmName: 'No coincide.' });
  const preview = await deletionPreview(company, opts.requesterCompanyId);
  if (!preview.canDelete) throw new HttpError(409, preview.blockers.join(' '));

  // Archivos a borrar después (si la base falla, los archivos quedan intactos).
  const id = company.id;
  const replacements = { id };
  const privateKeys = await sequelize.query<{ key: string }>(
    `SELECT "fileKey" AS key FROM "Blueprint" WHERE "companyId" = :id UNION ALL SELECT "fileKey" FROM "Payslip" WHERE "companyId" = :id`,
    { replacements, type: QueryTypes.SELECT },
  );
  const publicUrls = await sequelize.query<{ url: string }>(
    `SELECT "avatarUrl" AS url FROM "User" WHERE "companyId" = :id AND "avatarUrl" IS NOT NULL`,
    { replacements, type: QueryTypes.SELECT },
  );
  if (company.logoUrl) publicUrls.push({ url: company.logoUrl });

  await sequelize.transaction(async (transaction) => {
    const run = (sql: string) => sequelize.query(sql, { replacements, transaction });
    // Nadie más puede estar cobrando o facturando esta empresa mientras se borra.
    await run(`SELECT pg_advisory_xact_lock(4244, :id)`);
    // Se vuelve a chequear adentro de la transacción (por si entró un pago recién).
    const [{ blocked }] = await sequelize.query<{ blocked: number }>(
      `SELECT ((SELECT COUNT(*) FROM "Invoice" WHERE "companyId" = :id AND status = 'issued') + (SELECT COUNT(*) FROM "Payment" WHERE "companyId" = :id AND status = 'approved'))::int AS blocked`,
      { replacements, transaction, type: QueryTypes.SELECT },
    );
    if (blocked) throw new HttpError(409, 'La empresa tiene facturas o pagos: no se puede borrar.');

    // La auditoría se conserva sin la empresa (y con su nombre, para saber de quién era).
    await sequelize.query(
      `UPDATE "AuditLog" SET "companyId" = NULL, meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('deletedCompany', CAST(:name AS text)) WHERE "companyId" = :id`,
      { replacements: { id, name: company.name }, transaction },
    );
    await run(`DELETE FROM "Invoice" WHERE "companyId" = :id`);
    await run(`DELETE FROM "Payment" WHERE "companyId" = :id`);
    await run(`DELETE FROM "CheckIn" WHERE "companyId" = :id`);
    await run(`DELETE FROM "Blueprint" WHERE "companyId" = :id`);
    await run(`DELETE FROM "Payslip" WHERE "companyId" = :id`);
    await run(`DELETE FROM "ServiceOrder" WHERE "companyId" = :id`); // sus ítems y contenedores, en cascada
    await run(`DELETE FROM "Item" WHERE "companyId" = :id`); // contenido fijo de contenedores, en cascada
    await run(`DELETE FROM "Category" WHERE "companyId" = :id`);
    await run(`DELETE FROM "Event" WHERE "companyId" = :id`);
    await run(`DELETE FROM "Location" WHERE "companyId" = :id`);
    await run(`DELETE FROM "Employee" WHERE "companyId" = :id`);
    await run(`DELETE FROM "User" WHERE "companyId" = :id`); // links de acceso y blanqueos, en cascada
    await run(`DELETE FROM "Role" WHERE "companyId" = :id`); // permisos del rol, en cascada
    await run(`DELETE FROM "Company" WHERE id = :id`);
  });

  // Archivos: si alguno falla, no se corta (la empresa ya no existe).
  await Promise.allSettled([...privateKeys.map((f) => deletePrivateFile(f.key)), ...publicUrls.map((f) => deleteByUrl(f.url))]);
  return preview;
};
