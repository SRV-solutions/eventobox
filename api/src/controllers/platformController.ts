import { Request, Response } from 'express';
import { literal, Op } from 'sequelize';
import { sequelize } from '../config/database';
import { env } from '../config/env';
import { getPlan, PLANS } from '../config/plans';
import { Company, Feedback, Invoice, Payment, Role, User } from '../models';
import { checkArca, isArcaConfigured } from '../services/arca';
import { confirmPayment, invoicePayment, registerManualPayment } from '../services/billing';
import { chargesSummary, currentChargesByCompany, prepareCompanyCharge, prepareMonthlyCharges } from '../services/charges';
import { getBillingSettings, saveBillingSettings } from '../services/settings';
import { platformAnalytics } from '../services/analytics';
import { createDemoCompany } from '../services/demo';
import { deleteCompany, deletionPreview } from '../services/companyDeletion';
import { deleteTeamMember } from '../services/userDeletion';
import { hasLogin } from '../models/User';
import { getBlueRate, usdToArs } from '../services/dollar';
import { button, details, isEmailConfigured, paragraph, sendEmail, sendEmailResult } from '../services/email';
import { cloneTemplateRoles } from '../services/roles';
import { isR2Configured } from '../services/storage';
import { isMercadoPagoConfigured } from '../services/mercadopago';
import { effectivePlan, parseDeal } from '../services/plan';
import { addDays, subscriptionState, todayAR } from '../services/subscription';
import { HttpError, parseId } from '../utils/http';
import { parseCompanyInput } from '../utils/companyInput';
import { createMailLoginLink, deliverTemporaryPassword, EMAIL_RE, generateTemporaryPassword, hashPassword } from '../services/users';

const count = (table: string, extra = '') =>
  literal(`(SELECT COUNT(*) FROM "${table}" x WHERE x."companyId" = "Company"."id" ${extra})::int`);

const withState = (company: Company) => ({ ...company.toJSON(), subscription: subscriptionState(company), effective: effectivePlan(company) });

/** Resumen de la plataforma: empresas, ingresos y estado de las integraciones. */
export const overview = async (_req: Request, res: Response) => {
  const all = await Company.findAll();
  // Las empresas DEMO no cuentan en el resumen (empresas, estados ni ingresos).
  const companies = all.filter((c) => !c.isDemo);
  const states = companies.map((c) => subscriptionState(c).state);
  const rate = await getBlueRate().catch(() => null);
  const mrrUsd = companies.filter((c, i) => c.status === 'active' && states[i] !== 'blocked').reduce((s, c) => s + effectivePlan(c).priceUsd, 0);
  const since = new Date(Date.now() - 30 * 86400_000);
  const [collected, openFeedback, charges, billingSettings] = await Promise.all([
    Payment.sum('amountArs', { where: { status: 'approved', paidAt: { [Op.gte]: since } } }),
    Feedback.count({ where: { status: 'open' } }),
    chargesSummary(),
    getBillingSettings(),
  ]);
  res.json({
    openFeedback,
    charges,
    billingSettings,
    companies: companies.length,
    demoCompanies: all.length - companies.length,
    byState: { active: 0, grace: 0, blocked: 0, suspended: 0, ...Object.fromEntries(['active', 'grace', 'blocked', 'suspended'].map((s) => [s, states.filter((x) => x === s).length])) },
    mrrUsd,
    mrrArs: rate ? usdToArs(mrrUsd, rate.sell) : null,
    collectedLast30DaysArs: Number(collected || 0),
    rate,
    integrations: {
      mercadoPago: isMercadoPagoConfigured(),
      arca: isArcaConfigured(),
      arcaProduction: env.arca.production,
      r2: isR2Configured(),
      email: isEmailConfigured(),
    },
  });
};

export const listCompanies = async (_req: Request, res: Response) => {
  const companies = await Company.findAll({
    attributes: {
      include: [
        [count('User'), 'userCount'],
        [count('Item'), 'itemCount'],
        [count('ServiceOrder', `AND x.status <> 'disassembled'`), 'activeOrderCount'],
      ],
    },
    order: [['name', 'ASC']],
  });
  const charges = await currentChargesByCompany();
  res.json(companies.map((c) => ({ ...withState(c), charge: charges.get(c.id) ?? null })));
};

const findCompany = async (req: Request) => {
  const company = await Company.findByPk(parseId(req.params.id));
  if (!company) throw new HttpError(404, 'Empresa no encontrada.');
  return company;
};

export const getCompany = async (req: Request, res: Response) => {
  const company = await findCompany(req);
  const [payments, invoices, people, settings] = await Promise.all([
    Payment.findAll({ where: { companyId: company.id }, include: [Invoice], order: [['createdAt', 'DESC']], limit: 50 }),
    Invoice.findAll({ where: { companyId: company.id }, order: [['createdAt', 'DESC']], limit: 50 }),
    User.findAll({
      where: { companyId: company.id },
      attributes: ['id', 'username', 'email', 'firstname', 'lastname', 'roleId', 'access', 'accessUntil', 'disabledAt', 'lastLoginAt', 'isSuperAdmin'],
      include: [{ model: Role, attributes: ['roleName'] }],
      order: [['firstname', 'ASC'], ['lastname', 'ASC'], ['username', 'ASC']],
    }),
    getBillingSettings(),
  ]);
  // A quién le llegan los avisos de cobro, para que el panel lo diga antes de confirmar.
  const billingNotify = { companies: settings.notifyCompanies, copyTo: settings.notifyCopyTo };
  const users = people.map((u) => ({
    id: u.id,
    username: u.username,
    email: u.email,
    firstname: u.firstname,
    lastname: u.lastname,
    isAdmin: u.roleId === env.adminRoleId,
    isSuperAdmin: u.isSuperAdmin,
    roleName: u.roleId === env.adminRoleId ? 'Administrador' : u.Role?.roleName ?? null,
    access: u.access,
    accessUntil: u.accessUntil,
    disabled: !!u.disabledAt,
    hasLogin: hasLogin(u),
    lastLoginAt: u.lastLoginAt,
  }));
  const admins = users.filter((u) => u.isAdmin);
  res.json({ ...withState(company), payments, invoices, admins, users, billingNotify });
};

/** Alta de una empresa junto con su primer administrador (que después crea al resto). */
export const createCompany = async (req: Request, res: Response) => {
  const data = parseCompanyInput(req.body);
  const admin = req.body.admin || {};
  const username = String(admin.username || '').trim();
  const email = String(admin.email || '').trim();
  // Contraseña temporal: la que escribió SRV o una generada. Le llega por mail y la cambia al entrar.
  const typedPassword = String(admin.password || '');
  if (!/^[a-zA-Z0-9_.-]+$/.test(username)) throw new HttpError(400, 'Usuario del administrador inválido.', { username: 'Solo letras, números, puntos y guiones.' });
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Email del administrador inválido.', { email: 'Email inválido.' });
  if (typedPassword && typedPassword.length < 8) throw new HttpError(400, 'La contraseña del administrador debe tener al menos 8 caracteres.', { password: 'Mínimo 8 caracteres.' });
  const password = typedPassword || generateTemporaryPassword();
  const plan = PLANS.find((p) => p.id === req.body.plan) ?? getPlan('profesional');
  // Precio del plan, salvo que SRV le ponga uno especial.
  const price = req.body.monthlyPriceUsd !== undefined && req.body.monthlyPriceUsd !== '' ? Number(req.body.monthlyPriceUsd) : plan.priceUsd;
  if (!Number.isFinite(price) || price < 0) throw new HttpError(400, 'Precio mensual inválido.');

  const { company, adminId } = await sequelize.transaction(async (t) => {
    const c = await Company.create(
      { ...data, plan: plan.id, monthlyPriceUsd: price, status: 'active', paidUntil: addDays(todayAR(), env.billing.trialDays) },
      { transaction: t },
    );
    await cloneTemplateRoles(c.id, t);
    const created = await User.create(
      {
        companyId: c.id,
        username,
        email,
        firstname: String(admin.firstname || '').trim() || null,
        lastname: String(admin.lastname || '').trim() || null,
        password: await hashPassword(password),
        mustChangePassword: true,
        roleId: env.adminRoleId,
      },
      { transaction: t },
    );
    return { company: c, adminId: created.id };
  });
  const link = await createMailLoginLink(adminId);

  const mailed = await sendEmail({
    to: email,
    subject: `Bienvenidos a Event Box, ${company.name}`,
    title: '¡Ya tienen Event Box!',
    body:
      paragraph(`Hola ${String(admin.firstname || '').trim() || username}, creamos la cuenta de ${company.name} en Event Box.`) +
      details([
        ['Tu usuario', username],
        ['Contraseña temporal', password],
        ['Tu rol', 'Administrador de la empresa'],
        ['Plan', `${plan.name} (hasta ${plan.maxUsers} usuarios)`],
        ['Período de prueba', `${env.billing.trialDays} días`],
      ]) +
      paragraph('Tocá el botón para entrar directo y elegir tu contraseña (sirve una sola vez y vence en 72 horas). Si ya no funciona, entrá con tu usuario y la contraseña temporal.') +
      button('Entrar a Event Box', link) +
      paragraph('Desde Mi empresa podés subir el logo, cargar los datos para la factura y crear los usuarios de tu equipo.'),
  });

  // Si el mail no salió, SRV ve la contraseña generada para pasársela por otro medio.
  res.status(201).json({ ...withState(company), mailed, temporaryPassword: !mailed && !typedPassword ? password : undefined });
};

export const updateCompany = async (req: Request, res: Response) => {
  const company = await findCompany(req);
  const updates: Record<string, unknown> = parseCompanyInput(req.body, true);
  if (req.body.status !== undefined) {
    if (!['active', 'suspended'].includes(req.body.status)) throw new HttpError(400, 'Estado inválido.');
    updates.status = req.body.status;
  }
  if (req.body.plan !== undefined && req.body.plan !== company.plan) {
    const plan = PLANS.find((p) => p.id === req.body.plan);
    if (!plan) throw new HttpError(400, 'Plan inválido.');
    updates.plan = plan.id;
    updates.monthlyPriceUsd = plan.priceUsd; // Si además mandan un precio especial, lo pisa abajo.
  }
  if (req.body.monthlyPriceUsd !== undefined && req.body.monthlyPriceUsd !== '' && (req.body.plan === undefined || req.body.plan === company.plan || Number(req.body.monthlyPriceUsd) !== Number(company.monthlyPriceUsd))) {
    const price = Number(req.body.monthlyPriceUsd);
    if (!Number.isFinite(price) || price < 0) throw new HttpError(400, 'Precio mensual inválido.');
    updates.monthlyPriceUsd = price;
  }
  if (req.body.paidUntil !== undefined) {
    if (req.body.paidUntil !== null && !/^\d{4}-\d{2}-\d{2}$/.test(req.body.paidUntil)) throw new HttpError(400, 'Fecha inválida.');
    updates.paidUntil = req.body.paidUntil;
  }
  // Desbloqueo manual: entra hasta ese día sin registrar pago, sin factura y sin mails. `null` lo quita.
  if (req.body.accessUntil !== undefined && req.body.accessUntil !== company.accessUntil) {
    const until = req.body.accessUntil || null;
    if (until !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < todayAR())) {
      throw new HttpError(400, 'Elegí una fecha de hoy en adelante.', { accessUntil: 'De hoy en adelante.' });
    }
    updates.accessUntil = until;
  }
  // Acuerdo especial: `deal: null` lo quita; un objeto lo crea o reemplaza.
  if (req.body.deal !== undefined) Object.assign(updates, parseDeal(req.body.deal));
  await company.update(updates);
  res.json(withState(company));
};

export const addManualPayment = async (req: Request, res: Response) => {
  const company = await findCompany(req);
  const result = await registerManualPayment(company, { invoice: req.body.invoice !== false });
  res.status(201).json(result);
};

/** SRV confirma que llegó la transferencia de un cobro pendiente. */
export const approvePayment = async (req: Request, res: Response) => {
  const settings = await getBillingSettings();
  res.json(await confirmPayment(parseId(req.params.paymentId), { invoice: settings.autoInvoice }));
};

/** Arma ahora el cobro del mes de una empresa (aunque esté en prueba). */
export const prepareCharge = async (req: Request, res: Response) => {
  res.status(201).json(await prepareCompanyCharge(await findCompany(req)));
};

/** Arma ahora el cobro del mes de todas las empresas que lo deben (lo mismo que corre solo el día de cobro). */
export const runCharges = async (_req: Request, res: Response) => {
  res.json(await prepareMonthlyCharges());
};

export const getSettings = async (_req: Request, res: Response) => {
  res.json(await getBillingSettings());
};

export const updateSettings = async (req: Request, res: Response) => {
  res.json(await saveBillingSettings(req.body ?? {}, req.user!.id));
};

/** Qué se borraría de una empresa y si se puede borrar (antes de confirmar). */
export const companyDeletionPreview = async (req: Request, res: Response) => {
  res.json(await deletionPreview(await findCompany(req), req.user!.companyId));
};

/** Borra una empresa y todo lo suyo (no se puede si tiene facturas emitidas o pagos aprobados). */
export const removeCompany = async (req: Request, res: Response) => {
  const company = await findCompany(req);
  const result = await deleteCompany(company, { requesterCompanyId: req.user!.companyId, confirmName: String(req.body?.confirmName ?? '') });
  res.json({ message: `${result.name} se borró, con todos sus datos.`, ...result });
};

/** Analíticas de la plataforma (Panel SRV → Analíticas). */
export const analytics = async (req: Request, res: Response) => {
  res.json(await platformAnalytics({ days: Number(req.query.days) || 30, includeDemo: req.query.demo === '1' }));
};

/** Crea una empresa DEMO con datos de prueba. No manda mails: devuelve el usuario y la contraseña del admin. */
export const createDemo = async (_req: Request, res: Response) => {
  const result = await createDemoCompany();
  res.status(201).json({ ...withState(result.company), login: result.login, team: result.team, counts: result.counts });
};

/** Prueba la conexión con ARCA (certificado, login y punto de venta) sin emitir nada. */
export const testArca = async (_req: Request, res: Response) => {
  res.json(await checkArca());
};

export const retryInvoice = async (req: Request, res: Response) => {
  if (!isArcaConfigured()) throw new HttpError(503, 'ARCA no está configurado en el servidor.');
  res.json(await invoicePayment(parseId(req.params.paymentId)));
};

/** Borra un usuario de cualquier empresa (no al equipo de SRV, ni a vos, ni al único administrador). Sin mails. */
export const removeUser = async (req: Request, res: Response) => {
  const user = await User.findByPk(parseId(req.params.id, 'usuario'));
  if (!user || !user.companyId) throw new HttpError(404, 'Usuario no encontrado.');
  const result = await deleteTeamMember(user, { requesterId: req.user!.id });
  res.json({ message: result.message });
};

/** Blanquea la contraseña de cualquier usuario (por ejemplo, el administrador de una empresa). */
export const resetUserPassword = async (req: Request, res: Response) => {
  const user = await User.findByPk(parseId(req.params.id, 'usuario'));
  if (!user) throw new HttpError(404, 'Usuario no encontrado.');
  if (user.id === req.user!.id) throw new HttpError(400, 'Tu propia contraseña la cambiás desde Mi perfil.');
  if (!user.username || user.access === 'none') throw new HttpError(400, 'Esa persona no entra a la app.');
  const password = generateTemporaryPassword();
  await user.update({ password: await hashPassword(password), mustChangePassword: true });
  const delivery = await deliverTemporaryPassword(user, password, { generated: true, isNew: false });
  res.json({ message: `Contraseña de ${user.username} blanqueada.${delivery.note}`, temporaryPassword: delivery.temporaryPassword });
};

/** Manda un mail de prueba y devuelve el motivo exacto si Resend lo rechaza. */
export const testEmail = async (req: Request, res: Response) => {
  const me = await User.findByPk(req.user!.id, { attributes: ['email'] });
  const to = String(req.body.to || me?.email || '').trim();
  if (!EMAIL_RE.test(to)) throw new HttpError(400, 'Poné un email válido para la prueba.');
  const result = await sendEmailResult({
    to,
    subject: 'Prueba de mail de Event Box',
    title: 'Prueba de mail',
    body: paragraph('Si te llegó este mail, los mails de Event Box funcionan: bienvenidas, contraseñas temporales y recuperación.'),
  });
  res.json({ ...result, to, from: env.email.from, configured: isEmailConfigured() });
};

/** Roles disponibles (para mostrar en el panel). */
export const listRoles = async (_req: Request, res: Response) => {
  res.json(await Role.findAll({ order: [['id', 'ASC']] }));
};
