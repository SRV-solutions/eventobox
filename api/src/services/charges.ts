import { Op } from 'sequelize';
import { sequelize } from '../config/database';
import { env } from '../config/env';
import { Company, Invoice, Payment } from '../models';
import { HttpError } from '../utils/http';
import { isArcaConfigured } from './arca';
import { invoicePayment, periodLabel, sendBillingEmail } from './billing';
import { getBlueRate, usdToArs } from './dollar';
import { button, details, paragraph } from './email';
import { effectivePlan } from './plan';
import { BillingSettings, getBillingSettings, TransferAccount } from './settings';
import { monthEnd, periodDueDate, subscriptionState, todayAR } from './subscription';

/**
 * Cobro del mes por transferencia.
 *
 * El día BILLING_CHARGE_DAY (5) Event Box arma, para cada empresa que debe el mes, un cargo en pesos
 * (abono en USD × dólar blue de ese día) y emite la factura en ARCA. El mail con el monto, el alias y la
 * factura le llega a la empresa solo si SRV activó "Avisar por mail a las empresas" (si no, solo a la
 * copia de SRV). Cuando la plata llega, SRV lo confirma desde el Panel SRV.
 *
 * Corre solo una vez por hora (de 9 a 21, hora argentina) a partir del día de cobro: si el servidor
 * estuvo caído el 5, lo hace al volver. Una empresa que estaba en prueba recibe el cobro cuando la
 * prueba termina. Hay un solo cargo por empresa y mes (índice único en la base).
 */

const fmtDate = (ymd: string | null | undefined) => (ymd ? ymd.slice(0, 10).split('-').reverse().join('/') : null);
const fmtArs = (n: number | string) => `$ ${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

/** Por qué una empresa no recibe el cobro del mes (null = sí lo recibe). `force` lo arma aunque esté en prueba o bloqueada. */
export const chargeSkipReason = (company: Company, period: string, force = false): string | null => {
  if (company.isDemo) return 'Empresa demo (no se cobra)';
  if (company.status === 'suspended') return 'Suspendida';
  if (company.paidUntil && company.paidUntil >= monthEnd(period)) return 'El mes ya está pago';
  if (effectivePlan(company).priceUsd <= 0) return 'Sin cargo (acuerdo especial a USD 0)';
  if (force) return null;
  if (company.paidUntil && company.paidUntil >= todayAR()) return `En prueba / cubierta hasta el ${fmtDate(company.paidUntil)}`;
  const sub = subscriptionState(company);
  // Desbloqueada a mano: SRV decide cuándo cobrarle (con "Armar cobro" en su ficha).
  if (sub.manualUntil) return `Desbloqueada a mano hasta el ${fmtDate(sub.manualUntil)}`;
  if (sub.state === 'blocked') return 'Bloqueada por falta de pago';
  return null;
};

/** Aviso del cobro (monto, vencimiento, datos para transferir y factura). A la empresa solo si está activado. */
const notifyCharge = async (paymentId: number, transfer: TransferAccount) => {
  const payment = await Payment.findByPk(paymentId, { include: [Company, Invoice] });
  const company = payment?.Company;
  if (!payment || !company) return;
  const invoice = payment.Invoice?.status === 'issued' ? payment.Invoice : null;
  const label = periodLabel(payment.period);

  await sendBillingEmail(company, {
    subject: `Abono de Event Box · ${label}`,
    title: `Abono de ${label}`,
    body:
      paragraph(`Hola, ${company.name}. Ya está el abono de Event Box de ${label}.`) +
      details([
        ['Monto a transferir', fmtArs(payment.amountArs)],
        ['Equivale a', `USD ${Number(payment.amountUsd).toLocaleString('es-AR')} al dólar blue de ${fmtArs(payment.exchangeRate)}`],
        ['Vence', fmtDate(payment.dueDate)],
        ['Alias', transfer.alias],
        ['Titular', transfer.holder],
        ['CUIT', transfer.cuit],
        ['Banco', transfer.bank],
        ['CBU / CVU', transfer.cbu],
        ['Factura', invoice ? `C ${String(invoice.pointOfSale).padStart(5, '0')}-${String(invoice.voucherNumber).padStart(8, '0')}` : null],
      ]) +
      paragraph('Transferí el monto exacto al alias. Apenas confirmamos la transferencia, el mes queda pago.') +
      (invoice ? paragraph('La factura de ARCA está en Event Box, en Mi empresa, para descargar.') : '') +
      button('Ver el abono', `${env.appUrl}/billing`),
  });
};

export interface ChargeResult {
  companyId: number;
  company: string;
  paymentId?: number;
  amountArs?: number;
  invoice?: 'issued' | 'failed' | 'none';
  invoiceError?: string | null;
  skipped?: string;
  error?: string;
}

/** Arma el cargo del mes de una empresa (si no lo tiene), lo factura y avisa por mail. */
const createCharge = async (company: Company, period: string, settings: BillingSettings): Promise<ChargeResult> => {
  const transfer = settings.transfer!;
  const rate = await getBlueRate();
  const amountUsd = effectivePlan(company).priceUsd;

  const payment = await sequelize.transaction(async (t) => {
    // Un solo cargo por empresa y mes, aunque el programador y el botón del panel corran a la vez.
    await sequelize.query('SELECT pg_advisory_xact_lock(4244, :id)', { replacements: { id: company.id }, transaction: t });
    const existing = await Payment.findOne({ where: { companyId: company.id, period, method: 'transfer' }, transaction: t });
    if (existing) return null;
    return Payment.create(
      {
        companyId: company.id,
        period,
        amountUsd,
        exchangeRate: rate.sell,
        amountArs: usdToArs(amountUsd, rate.sell),
        method: 'transfer',
        status: 'pending',
        dueDate: periodDueDate(period),
      },
      { transaction: t },
    );
  });
  const base = { companyId: company.id, company: company.name };
  if (!payment) return { ...base, skipped: 'Ya tiene el cobro del mes' };

  const invoice = settings.autoInvoice && isArcaConfigured() ? await invoicePayment(payment.id) : null;
  await notifyCharge(payment.id, transfer).catch((err) => console.error('[eventbox] Mail del cobro', payment.id, err));
  return {
    ...base,
    paymentId: payment.id,
    amountArs: Number(payment.amountArs),
    invoice: invoice?.status ?? 'none',
    invoiceError: invoice?.status === 'failed' ? invoice.error : null,
  };
};

const requireTransfer = (settings: BillingSettings) => {
  if (!settings.transfer) throw new HttpError(409, 'Primero cargá el alias para transferencias (Panel SRV → Cobros del mes).');
};

/** Arma el cobro del mes de todas las empresas que lo deben. */
export const prepareMonthlyCharges = async (settings?: BillingSettings) => {
  const s = settings ?? (await getBillingSettings());
  requireTransfer(s);
  const period = todayAR().slice(0, 7);
  const companies = await Company.findAll({ order: [['id', 'ASC']] });
  const charged = new Set(
    (await Payment.findAll({ where: { period, method: 'transfer' }, attributes: ['companyId'] })).map((p) => p.companyId),
  );

  const results: ChargeResult[] = [];
  for (const company of companies) {
    const base = { companyId: company.id, company: company.name };
    if (charged.has(company.id)) {
      results.push({ ...base, skipped: 'Ya tiene el cobro del mes' });
      continue;
    }
    const reason = chargeSkipReason(company, period);
    if (reason) {
      results.push({ ...base, skipped: reason });
      continue;
    }
    try {
      results.push(await createCharge(company, period, s));
    } catch (err) {
      console.error('[eventbox] No se pudo armar el cobro de', company.id, err);
      results.push({ ...base, error: err instanceof Error ? err.message : 'Error inesperado.' });
    }
  }
  return { period, results };
};

/** Arma el cobro del mes de una empresa desde el Panel SRV (aunque esté en prueba o bloqueada). */
export const prepareCompanyCharge = async (company: Company) => {
  const settings = await getBillingSettings();
  requireTransfer(settings);
  const period = todayAR().slice(0, 7);
  const reason = chargeSkipReason(company, period, true);
  if (reason) throw new HttpError(409, `No se arma el cobro: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`);
  const result = await createCharge(company, period, settings);
  if (result.skipped) throw new HttpError(409, `${company.name} ya tiene el cobro de ${periodLabel(period)}.`);
  return result;
};

/** Resumen del cobro del mes en curso para el Panel SRV. */
export const chargesSummary = async () => {
  const period = todayAR().slice(0, 7);
  const charges = await Payment.findAll({ where: { period, method: 'transfer' }, include: [{ model: Invoice, attributes: ['status'] }] });
  const day = Number(todayAR().slice(8, 10));
  return {
    period,
    chargeDay: env.billing.chargeDay,
    /** Antes del día de cobro: cuándo se arman solos. Después ya corre todos los días (empresas que salen de la prueba). */
    nextRun: day < env.billing.chargeDay ? `${period}-${String(env.billing.chargeDay).padStart(2, '0')}` : null,
    total: charges.length,
    paid: charges.filter((c) => c.status === 'approved').length,
    pending: charges.filter((c) => c.status === 'pending').length,
    pendingArs: charges.filter((c) => c.status === 'pending').reduce((sum, c) => sum + Number(c.amountArs), 0),
    invoiced: charges.filter((c) => c.Invoice?.status === 'issued').length,
    invoiceFailed: charges.filter((c) => c.Invoice?.status === 'failed').length,
  };
};

/** Cobro del mes en curso de cada empresa (para la lista del Panel SRV). */
export const currentChargesByCompany = async () => {
  const charges = await Payment.findAll({
    where: { period: todayAR().slice(0, 7), method: 'transfer', status: { [Op.in]: ['pending', 'approved'] } },
    attributes: ['id', 'companyId', 'status', 'amountArs'],
    include: [{ model: Invoice, attributes: ['status'] }],
  });
  return new Map(charges.map((c) => [c.companyId, { id: c.id, status: c.status, amountArs: c.amountArs, invoice: c.Invoice?.status ?? null }]));
};

// ---------- Programador ----------

let running = false;

/** Lo que corre cada hora: a partir del día de cobro, en horario de oficina, si está activado y hay alias. */
export const runScheduledCharges = async () => {
  if (running) return;
  running = true;
  try {
    const now = new Date(Date.now() - 3 * 3600_000); // hora argentina
    const day = now.getUTCDate();
    const hour = now.getUTCHours();
    if (day < env.billing.chargeDay || hour < 9 || hour >= 21) return;
    const settings = await getBillingSettings();
    if (!settings.autoCharges || !settings.transfer) return;
    const { period, results } = await prepareMonthlyCharges(settings);
    const created = results.filter((r) => r.paymentId);
    const failed = results.filter((r) => r.error || r.invoice === 'failed');
    if (created.length || failed.length) {
      console.log(`[eventbox] Cobros de ${period}: ${created.length} armados, ${failed.length} con error.`, failed);
    }
  } catch (err) {
    console.error('[eventbox] Error al armar los cobros del mes:', err);
  } finally {
    running = false;
  }
};

export const startChargeScheduler = () => {
  setTimeout(() => void runScheduledCharges(), 60_000).unref();
  setInterval(() => void runScheduledCharges(), 60 * 60_000).unref();
};
