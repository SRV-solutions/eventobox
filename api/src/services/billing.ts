import { Op, Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { env } from '../config/env';
import { Company, Invoice, Payment, User } from '../models';
import { HttpError } from '../utils/http';
import { ArcaError, isArcaConfigured, issueVoucher } from './arca';
import { getBlueRate, usdToArs } from './dollar';
import { button, details, paragraph, sendEmail } from './email';
import { effectivePlan } from './plan';
import { createCheckout, getMpPayment, isMercadoPagoConfigured } from './mercadopago';
import { getBillingSettings } from './settings';
import { monthEnd, nextPeriod } from './subscription';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const periodLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

/** Cuánto paga la empresa por el próximo mes, convertido a pesos con el dólar blue de ahora. */
export const quoteFor = async (company: Company) => {
  const rate = await getBlueRate();
  const amountUsd = effectivePlan(company).priceUsd;
  const { period, from, to } = nextPeriod(company);
  return { period, periodLabel: periodLabel(period), from, to, amountUsd, rate, amountArs: usdToArs(amountUsd, rate.sell) };
};

/** Crea (o reutiliza) el pago pendiente del próximo mes y devuelve el link de Mercado Pago. */
export const startCheckout = async (company: Company) => {
  if (!isMercadoPagoConfigured()) throw new HttpError(503, 'El cobro con Mercado Pago todavía no está habilitado. Contactá a SRV.');
  if (company.isDemo) throw new HttpError(409, 'Es una empresa demo: no se paga.');
  const quote = await quoteFor(company);

  // Si ya está armado el cobro del mes (y su factura), se paga ese: mismo monto que la factura.
  const charge = await Payment.findOne({ where: { companyId: company.id, period: quote.period, method: 'transfer', status: 'pending' } });

  // Si ya hay un checkout de hoy para el mismo mes y monto, se reutiliza (no se duplican pagos).
  const existing = charge ?? await Payment.findOne({
    where: {
      companyId: company.id,
      period: quote.period,
      status: 'pending',
      amountArs: quote.amountArs,
      mpPreferenceId: { [Op.ne]: null },
      createdAt: { [Op.gte]: new Date(Date.now() - 24 * 3600_000) },
    },
  });
  const payment =
    existing ??
    (await Payment.create({
      companyId: company.id,
      period: quote.period,
      amountUsd: quote.amountUsd,
      exchangeRate: quote.rate.sell,
      amountArs: quote.amountArs,
      method: 'mercadopago',
    }));

  const { preferenceId, checkoutUrl } = await createCheckout({
    paymentId: payment.id,
    title: `Event Box · suscripción ${quote.periodLabel} · ${company.name}`,
    amountArs: Number(payment.amountArs),
    payerEmail: company.email,
  });
  await payment.update({ mpPreferenceId: preferenceId });
  return { payment, checkoutUrl, quote };
};

/** Marca el pago como aprobado y extiende la suscripción un mes desde donde corresponda. */
const approve = async (payment: Payment, data: { mpPaymentId?: string; paidAt?: Date }, t: Transaction) => {
  const company = await Company.findByPk(payment.companyId, { lock: t.LOCK.UPDATE, transaction: t });
  if (!company) throw new HttpError(404, 'Empresa no encontrada.');
  // El pago cubre el mes calendario completo de su período.
  const coveredUntil = monthEnd(payment.period);
  if (!company.paidUntil || company.paidUntil < coveredUntil) {
    await company.update({ paidUntil: coveredUntil }, { transaction: t });
  }
  await payment.update(
    { status: 'approved', mpPaymentId: data.mpPaymentId ?? payment.mpPaymentId, paidAt: data.paidAt ?? new Date() },
    { transaction: t },
  );
  return company;
};


/**
 * Emite (o reintenta) la factura de un pago aprobado. Si ARCA falla, queda registrada como
 * `failed` con el motivo, para reintentar desde el panel de SRV.
 */
export const invoicePayment = async (paymentId: number) => {
  const payment = await Payment.findByPk(paymentId, { include: [Company, Invoice] });
  if (!payment || !payment.Company) throw new HttpError(404, 'Pago no encontrado.');
  if (payment.Company.isDemo) throw new HttpError(409, 'Las empresas demo no se facturan.');
  // El cargo del mes por transferencia se factura el día que se arma, antes de cobrarlo.
  const invoiceable = payment.status === 'approved' || (payment.status === 'pending' && payment.method === 'transfer');
  if (!invoiceable) throw new HttpError(409, 'Solo se factura un pago aprobado o el cobro del mes pendiente.');
  if (payment.Invoice?.status === 'issued') return payment.Invoice;

  const company = payment.Company;
  const from = `${payment.period}-01`;
  const to = new Date(Date.UTC(Number(payment.period.slice(0, 4)), Number(payment.period.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const base = {
    companyId: company.id,
    paymentId: payment.id,
    amountArs: payment.amountArs,
    receiverName: company.legalName || company.name,
    receiverTaxCondition: company.taxCondition,
    serviceFrom: from,
    serviceTo: to,
  };

  try {
    return await sequelize.transaction(async (t) => {
      const voucher = await issueVoucher(
        {
          amountArs: Number(payment.amountArs),
          serviceFrom: from,
          serviceTo: to,
          dueDate: payment.dueDate,
          receiver: { cuit: company.cuit, taxCondition: company.taxCondition },
        },
        t,
      );
      const data = { ...base, ...voucher, status: 'issued' as const, error: null };
      if (payment.Invoice) return payment.Invoice.update(data, { transaction: t });
      return Invoice.create(data, { transaction: t });
    });
  } catch (err) {
    const message = err instanceof ArcaError || err instanceof HttpError ? err.message : 'Error inesperado al emitir la factura.';
    if (!(err instanceof ArcaError)) console.error('[eventbox] Error al facturar el pago', payment.id, err);
    const failed = { ...base, status: 'failed' as const, error: message };
    return payment.Invoice ? payment.Invoice.update(failed) : Invoice.create(failed);
  }
};

/** Procesa el aviso de Mercado Pago: consulta el pago real y lo aplica una sola vez. */
export const handleMercadoPagoPayment = async (mpPaymentId: string) => {
  const mpPayment = await getMpPayment(mpPaymentId);
  const paymentId = Number(mpPayment.external_reference);
  if (!Number.isInteger(paymentId)) return { ignored: 'sin referencia de Event Box' };

  const result = await sequelize.transaction(async (t) => {
    const payment = await Payment.findByPk(paymentId, { lock: t.LOCK.UPDATE, transaction: t });
    if (!payment) return { ignored: 'pago inexistente' };
    if (payment.status === 'approved') return { ignored: 'ya aprobado' };

    if (mpPayment.status === 'approved') {
      const paidEnough = mpPayment.currency_id === 'ARS' && mpPayment.transaction_amount + 0.01 >= Number(payment.amountArs);
      if (!paidEnough) {
        console.error('[eventbox] Pago de Mercado Pago con monto distinto', mpPayment.id, mpPayment.transaction_amount, payment.amountArs);
        return { ignored: 'monto distinto' };
      }
      await approve(payment, { mpPaymentId: String(mpPayment.id), paidAt: mpPayment.date_approved ? new Date(mpPayment.date_approved) : undefined }, t);
      return { approved: payment.id };
    }
    if (['rejected', 'cancelled'].includes(mpPayment.status)) {
      await payment.update({ status: mpPayment.status === 'rejected' ? 'rejected' : 'cancelled', mpPaymentId: String(mpPayment.id) }, { transaction: t });
    }
    return { status: mpPayment.status };
  });

  if ('approved' in result) {
    if (isArcaConfigured()) await invoicePayment(result.approved as number);
    await notifyPaymentApproved(result.approved as number);
  }
  return result;
};

/** El email de la empresa y el de sus administradores. */
const companyRecipients = async (company: Company) => {
  const admins = await User.findAll({ where: { companyId: company.id, roleId: env.adminRoleId }, attributes: ['email'] });
  return [...new Set([company.email, ...admins.map((a) => a.email)].filter(Boolean) as string[])];
};

/**
 * Manda un aviso de cobros según el Panel SRV → Cobros del mes:
 * - a la empresa, solo si está activado "Avisar por mail a las empresas";
 * - a SRV (`notifyCopyTo`), siempre que haya un mail cargado, marcado como copia.
 * Devuelve a quién se mandó, para mostrarlo en el panel.
 */
export const sendBillingEmail = async (company: Company, mail: { subject: string; title: string; body: string }) => {
  const sent: { company: string[]; srv: string | null } = { company: [], srv: null };
  if (company.isDemo) return sent; // Las empresas demo nunca reciben (ni generan) mails de cobros.
  const settings = await getBillingSettings();
  if (settings.notifyCompanies) {
    const to = await companyRecipients(company);
    if (to.length && (await sendEmail({ ...mail, to }))) sent.company = to;
  }
  if (settings.notifyCopyTo) {
    const tag = settings.notifyCompanies ? 'Copia' : 'Solo a SRV, la empresa no lo recibió';
    const ok = await sendEmail({ ...mail, to: settings.notifyCopyTo, subject: `[${tag} · ${company.name}] ${mail.subject}` });
    if (ok) sent.srv = settings.notifyCopyTo;
  }
  return sent;
};

/** Aviso de pago recibido (a la empresa solo si está activado; ver sendBillingEmail). */
export const notifyPaymentApproved = async (paymentId: number) => {
  const payment = await Payment.findByPk(paymentId, { include: [Company, Invoice] });
  const company = payment?.Company;
  if (!payment || !company) return;

  const invoice = payment.Invoice?.status === 'issued' ? payment.Invoice : null;
  await sendBillingEmail(company, {
    subject: `Recibimos el pago de Event Box · ${periodLabel(payment.period)}`,
    title: '¡Pago recibido!',
    body:
      paragraph(`Gracias, ${company.name}. La suscripción a Event Box quedó al día.`) +
      details([
        ['Mes', periodLabel(payment.period)],
        ['Monto', `$ ${Number(payment.amountArs).toLocaleString('es-AR')}`],
        ['Paga hasta', company.paidUntil ? company.paidUntil.split('-').reverse().join('/') : null],
        ['Factura', invoice ? `C ${String(invoice.pointOfSale).padStart(5, '0')}-${String(invoice.voucherNumber).padStart(8, '0')}` : null],
      ]) +
      (invoice ? paragraph('La factura está disponible para descargar en Event Box, en Mi empresa.') : '') +
      button('Ver Mi empresa', `${env.appUrl}/billing`),
  });
};

/**
 * SRV confirma que recibió el pago de un cobro pendiente (la transferencia del mes): extiende la
 * suscripción y, si todavía no tiene factura, la emite.
 */
export const confirmPayment = async (paymentId: number, opts: { invoice: boolean }) => {
  const payment = await sequelize.transaction(async (t) => {
    const p = await Payment.findByPk(paymentId, { lock: t.LOCK.UPDATE, transaction: t });
    if (!p || p.method !== 'transfer') throw new HttpError(404, 'Cobro no encontrado.');
    if (p.status !== 'pending') throw new HttpError(409, 'Ese cobro no está pendiente.');
    await approve(p, {}, t);
    return p;
  });
  let invoice = await Invoice.findOne({ where: { paymentId: payment.id } });
  if (invoice?.status !== 'issued' && opts.invoice && isArcaConfigured()) invoice = await invoicePayment(payment.id);
  void notifyPaymentApproved(payment.id);
  return { payment, invoice };
};

/** Pago registrado a mano por SRV (transferencia, efectivo…). Se aprueba en el acto. */
export const registerManualPayment = async (company: Company, opts: { invoice: boolean }) => {
  if (company.isDemo) throw new HttpError(409, 'Las empresas demo no registran pagos ni se facturan.');
  // Si el cobro del mes ya está armado (y facturado), el pago es ese: mismo monto que la factura.
  const charge = await Payment.findOne({ where: { companyId: company.id, period: nextPeriod(company).period, method: 'transfer', status: 'pending' } });
  if (charge) return confirmPayment(charge.id, opts);

  const quote = await quoteFor(company);
  const payment = await sequelize.transaction(async (t) => {
    const p = await Payment.create(
      {
        companyId: company.id,
        period: quote.period,
        amountUsd: quote.amountUsd,
        exchangeRate: quote.rate.sell,
        amountArs: quote.amountArs,
        method: 'manual',
      },
      { transaction: t },
    );
    await approve(p, {}, t);
    return p;
  });
  const invoice = opts.invoice && isArcaConfigured() ? await invoicePayment(payment.id) : null;
  void notifyPaymentApproved(payment.id);
  return { payment, invoice };
};
