import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { Company } from '../models';
import { effectivePlan } from './plan';
import { addDays, subscriptionState, todayAR } from './subscription';

/**
 * Analíticas del Panel SRV: qué pasa en cada empresa y en toda la plataforma.
 * - La actividad sale de la auditoría (ingresos y cambios), sin contar a los superadmin de SRV.
 * - Las empresas DEMO se pueden incluir o no (por defecto no).
 */

const TZ = 'America/Argentina/Buenos_Aires';
const NOT_SRV = `("userId" IS NULL OR "userId" NOT IN (SELECT id FROM "User" WHERE "isSuperAdmin"))`;

/** Primer tramo de la ruta → módulo (lo que ve la empresa en el menú). */
const MODULES: Record<string, string> = {
  'service-orders': 'Órdenes',
  containers: 'Contenedores',
  items: 'Ítems',
  categories: 'Categorías',
  events: 'Eventos',
  locations: 'Lugares',
  blueprints: 'Documentos',
  payslips: 'Recibos de sueldo',
  payroll: 'Recibos de sueldo',
  checkins: 'Fichaje',
  team: 'Equipo',
  users: 'Equipo',
  roles: 'Equipo',
  company: 'Mi empresa',
  billing: 'Abono',
  me: 'Perfil',
  reports: 'Reportes',
};

type Row = Record<string, unknown>;
const q = <T extends Row>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
const num = (v: unknown) => Number(v ?? 0) || 0;
const byCompany = <T extends Row>(rows: T[]) => new Map(rows.map((r) => [num(r.companyId), r]));

export const platformAnalytics = async (opts: { days: number; includeDemo: boolean }) => {
  const days = [7, 30, 90].includes(opts.days) ? opts.days : 30;
  const today = todayAR();
  const sinceDate = addDays(today, -(days - 1));
  const since = `${sinceDate}T00:00:00-03:00`;
  const demoIds = (await Company.findAll({ where: { isDemo: true } as never, attributes: ['id'] })).map((c) => c.id);
  // Filtro de empresas demo para las consultas de plataforma (las tablas tienen "companyId").
  const noDemo = opts.includeDemo || !demoIds.length ? '' : `AND "companyId" NOT IN (${demoIds.map(Number).join(',')})`;
  const r = { since, sinceDate, today, tz: TZ };

  const [companies, users, audit, items, orders, events, checkins, payslips, docs, payments, daily, modules, revenue] = await Promise.all([
    Company.findAll({ order: [['name', 'ASC']] }),
    q(
      `SELECT "companyId", COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE access <> 'none' AND "disabledAt" IS NULL)::int AS "withLogin",
              COUNT(*) FILTER (WHERE "lastLoginAt" >= :since)::int AS active
         FROM "User" WHERE "companyId" IS NOT NULL AND NOT "isSuperAdmin" GROUP BY 1`,
      r,
    ),
    q(
      `SELECT "companyId",
              COUNT(*) FILTER (WHERE kind = 'login' AND "createdAt" >= :since)::int AS logins,
              COUNT(*) FILTER (WHERE kind = 'change' AND "createdAt" >= :since)::int AS changes,
              COUNT(DISTINCT "userId") FILTER (WHERE "createdAt" >= :since)::int AS people,
              MAX("createdAt") AS "lastActivity"
         FROM "AuditLog" WHERE "companyId" IS NOT NULL AND ${NOT_SRV} GROUP BY 1`,
      r,
    ),
    q(`SELECT "companyId", COUNT(*)::int AS total FROM "Item" WHERE "isActive" GROUP BY 1`, r),
    q(
      `SELECT "companyId", COUNT(*) FILTER (WHERE status <> 'disassembled')::int AS active,
              COUNT(*) FILTER (WHERE "createdDate" >= :sinceDate)::int AS created
         FROM "ServiceOrder" GROUP BY 1`,
      r,
    ),
    q(
      `SELECT "companyId", COUNT(*) FILTER (WHERE ("dateEvent" AT TIME ZONE :tz)::date >= :today)::int AS upcoming,
              COUNT(*) FILTER (WHERE ("dateEvent" AT TIME ZONE :tz)::date BETWEEN :sinceDate AND :today)::int AS recent
         FROM "Event" GROUP BY 1`,
      r,
    ),
    q(`SELECT "companyId", COUNT(*)::int AS total, COUNT(*) FILTER (WHERE "onSite")::int AS "onSite" FROM "CheckIn" WHERE "createdAt" >= :since GROUP BY 1`, r),
    q(`SELECT "companyId", COUNT(*)::int AS uploaded, COUNT(*) FILTER (WHERE status = 'signed')::int AS signed FROM "Payslip" WHERE "createdAt" >= :since GROUP BY 1`, r),
    q(`SELECT "companyId", COUNT(*)::int AS total FROM "Blueprint" WHERE "createdAt" >= :since GROUP BY 1`, r),
    q(
      `SELECT "companyId", COALESCE(SUM("amountArs") FILTER (WHERE status = 'approved'), 0) AS collected,
              COALESCE(SUM("amountArs") FILTER (WHERE status = 'approved' AND "paidAt" >= :since), 0) AS "collectedPeriod",
              COALESCE(SUM("amountArs") FILTER (WHERE status = 'pending' AND method = 'transfer'), 0) AS pending
         FROM "Payment" GROUP BY 1`,
      r,
    ),
    // Personas distintas por día: las que entraron y las que cambiaron algo.
    q(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              COUNT(DISTINCT a."userId") FILTER (WHERE a.kind = 'login')::int AS "loggedIn",
              COUNT(DISTINCT a."userId") FILTER (WHERE a.kind = 'change')::int AS "changed",
              COUNT(a.id) FILTER (WHERE a.kind = 'change')::int AS changes
         FROM generate_series(CAST(:sinceDate AS date), CAST(:today AS date), interval '1 day') d
         LEFT JOIN "AuditLog" a ON (a."createdAt" AT TIME ZONE :tz)::date = d::date
              AND a."companyId" IS NOT NULL AND ${NOT_SRV.replace(/"userId"/g, 'a."userId"')}
              ${noDemo.replace('"companyId"', 'a."companyId"')}
        GROUP BY d ORDER BY d`,
      r,
    ),
    q(
      `SELECT split_part(path, '/', 2) AS segment, COUNT(*)::int AS total
         FROM "AuditLog" WHERE kind = 'change' AND "createdAt" >= :since AND "companyId" IS NOT NULL AND ${NOT_SRV} ${noDemo}
        GROUP BY 1`,
      r,
    ),
    // Cobrado por mes (últimos 6), solo empresas reales.
    q(
      `SELECT to_char(("paidAt" AT TIME ZONE :tz), 'YYYY-MM') AS month, SUM("amountArs") AS total, COUNT(*)::int AS payments
         FROM "Payment" WHERE status = 'approved' AND "paidAt" >= date_trunc('month', now() AT TIME ZONE :tz) - interval '5 months'
          AND "companyId" NOT IN (SELECT id FROM "Company" WHERE "isDemo")
        GROUP BY 1`,
      r,
    ),
  ]);

  const maps = {
    users: byCompany(users),
    audit: byCompany(audit),
    items: byCompany(items),
    orders: byCompany(orders),
    events: byCompany(events),
    checkins: byCompany(checkins),
    payslips: byCompany(payslips),
    docs: byCompany(docs),
    payments: byCompany(payments),
  };

  const rows = companies
    .filter((c) => opts.includeDemo || !c.isDemo)
    .map((c) => {
      const g = (m: keyof typeof maps, field: string) => num(maps[m].get(c.id)?.[field]);
      const sub = subscriptionState(c);
      const plan = effectivePlan(c);
      return {
        id: c.id,
        name: c.name,
        isDemo: c.isDemo,
        plan: c.plan,
        priceUsd: c.isDemo ? 0 : plan.priceUsd,
        state: sub.state,
        manualUntil: sub.manualUntil,
        paidUntil: c.paidUntil,
        createdAt: c.createdAt,
        users: g('users', 'total'),
        usersWithLogin: g('users', 'withLogin'),
        activeUsers: g('users', 'active'),
        people: g('audit', 'people'),
        logins: g('audit', 'logins'),
        changes: g('audit', 'changes'),
        lastActivity: (maps.audit.get(c.id)?.lastActivity as string | null) ?? null,
        items: g('items', 'total'),
        activeOrders: g('orders', 'active'),
        ordersCreated: g('orders', 'created'),
        upcomingEvents: g('events', 'upcoming'),
        recentEvents: g('events', 'recent'),
        checkins: g('checkins', 'total'),
        checkinsOnSite: g('checkins', 'onSite'),
        payslips: g('payslips', 'uploaded'),
        payslipsSigned: g('payslips', 'signed'),
        documents: g('docs', 'total'),
        collectedArs: g('payments', 'collected'),
        collectedPeriodArs: g('payments', 'collectedPeriod'),
        pendingArs: g('payments', 'pending'),
      };
    });

  const real = rows.filter((x) => !x.isDemo);
  const sum = (list: typeof rows, f: keyof (typeof rows)[number]) => list.reduce((s, x) => s + num(x[f]), 0);

  // Módulos: se agrupan los tramos de ruta en lo que la empresa ve en el menú.
  const moduleTotals = new Map<string, number>();
  for (const m of modules) {
    const label = MODULES[String(m.segment)] ?? 'Otros';
    moduleTotals.set(label, (moduleTotals.get(label) ?? 0) + num(m.total));
  }

  // Últimos 6 meses, con los vacíos en 0.
  const months: { month: string; totalArs: number; payments: number }[] = [];
  const [y, mo] = today.split('-').map(Number);
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(y, mo - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    const row = revenue.find((x) => x.month === key);
    months.push({ month: key, totalArs: num(row?.total), payments: num(row?.payments) });
  }

  return {
    days,
    since: sinceDate,
    today,
    includeDemo: opts.includeDemo,
    demoCount: demoIds.length,
    totals: {
      companies: real.length,
      companiesActive: real.filter((x) => x.state === 'active' || x.state === 'grace').length,
      companiesBlocked: real.filter((x) => x.state === 'blocked').length,
      mrrUsd: real.filter((x) => x.state !== 'blocked' && x.state !== 'suspended').reduce((s, x) => s + x.priceUsd, 0),
      users: sum(rows, 'users'),
      activeUsers: sum(rows, 'activeUsers'),
      people: sum(rows, 'people'),
      logins: sum(rows, 'logins'),
      changes: sum(rows, 'changes'),
      ordersCreated: sum(rows, 'ordersCreated'),
      activeOrders: sum(rows, 'activeOrders'),
      checkins: sum(rows, 'checkins'),
      payslips: sum(rows, 'payslips'),
      documents: sum(rows, 'documents'),
      collectedPeriodArs: sum(real, 'collectedPeriodArs'),
      pendingArs: sum(real, 'pendingArs'),
    },
    daily: daily.map((d) => ({ day: String(d.day), loggedIn: num(d.loggedIn), changed: num(d.changed), changes: num(d.changes) })),
    modules: [...moduleTotals.entries()].map(([label, total]) => ({ label, total })).sort((a, b) => b.total - a.total),
    revenue: months,
    companies: rows,
  };
};
