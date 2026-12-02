import { Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { env } from '../config/env';
import { getPlan } from '../config/plans';
import { Category, CheckIn, Company, Employee, Event, Item, Location, Role, ServiceOrder, ServiceOrderItem, StoreItem, User } from '../models';
import { ServiceOrderStatus as S } from '../models/enums';
import { cloneTemplateRoles } from './roles';
import { addDays, todayAR } from './subscription';
import { generateTemporaryPassword, hashPassword } from './users';

/**
 * Empresas DEMO para probar Event Box de punta a punta: inventario con contenedores, lugares, eventos
 * pasados y próximos, órdenes en todas las etapas, equipo y fichajes. Quedan marcadas `isDemo`:
 * nunca se cobran, no se facturan, no mandan mails y no cuentan en los ingresos del Panel SRV.
 * Los emails del equipo demo son ficticios (@eventbox-demo.invalid, dominio reservado que no recibe correo).
 */

interface CategorySpec {
  code: string;
  name: string;
  type: string;
  count: number;
  value: number;
  weight: number;
  container?: boolean;
  /** Para contenedores: código de la categoría que guardan fija adentro y cuántas por contenedor. */
  holds?: { code: string; each: number };
}

interface Profile {
  name: string;
  legalName: string;
  plan: string;
  categories: CategorySpec[];
  locations: { name: string; address: string; city: string; lat: number; lng: number }[];
  events: { name: string; days: number; location: number; organizer: string; producer: string; client: string }[];
  team: { first: string; last: string; role: string; position: string; area: string; app: boolean }[];
}

const PROFILES: Profile[] = [
  {
    name: 'DEMO · Sonido Austral',
    legalName: 'Sonido Austral S.R.L. (demo)',
    // Plan con todos los módulos, para probar todo.
    plan: 'empresa',
    categories: [
      { code: 'LUZ-PAR-LED', name: 'PAR LED RGBW', type: 'ILUMINACION', count: 24, value: 180, weight: 4 },
      { code: 'LUZ-CAB-MOV', name: 'Cabeza móvil spot', type: 'ILUMINACION', count: 10, value: 1900, weight: 18 },
      { code: 'SON-LIN-ARR', name: 'Line array 12"', type: 'SONIDO', count: 12, value: 3200, weight: 42 },
      { code: 'SON-SUB-18', name: 'Sub 18"', type: 'SONIDO', count: 8, value: 2100, weight: 60 },
      { code: 'SON-CON-DIG', name: 'Consola digital 32 canales', type: 'SONIDO', count: 3, value: 5500, weight: 22 },
      { code: 'SON-MIC-INA', name: 'Micrófono inalámbrico', type: 'SONIDO', count: 16, value: 420, weight: 1 },
      { code: 'LED-MOD-P3', name: 'Módulo pantalla LED P3', type: 'PANTALLA', count: 30, value: 650, weight: 8 },
      { code: 'CAB-XLR-20', name: 'Cable XLR 20 m', type: 'CABLEADO', count: 40, value: 25, weight: 1 },
      { code: 'BAU-PAR', name: 'Baúl de PAR x4', type: 'BAUL', count: 3, value: 150, weight: 20, container: true, holds: { code: 'LUZ-PAR-LED', each: 4 } },
      { code: 'RAC-MIC', name: 'Rack de micrófonos x6', type: 'RACK', count: 2, value: 200, weight: 12, container: true, holds: { code: 'SON-MIC-INA', each: 6 } },
    ],
    locations: [
      { name: 'Costa Salguero', address: 'Av. Costanera Rafael Obligado 1221', city: 'CABA', lat: -34.5703, lng: -58.4004 },
      { name: 'La Rural', address: 'Av. Sarmiento 2704', city: 'CABA', lat: -34.5794, lng: -58.4219 },
      { name: 'Tecnópolis', address: 'Juan Zufriategui 4501', city: 'Villa Martelli', lat: -34.5583, lng: -58.5094 },
    ],
    events: [
      { name: 'Lanzamiento de marca Andes', days: -21, location: 1, organizer: 'Andes Bebidas', producer: 'Productora Norte', client: 'Andes Bebidas' },
      { name: 'Congreso de Medicina', days: -7, location: 2, organizer: 'Sociedad Médica', producer: 'Expo Eventos', client: 'Sociedad Médica' },
      { name: 'Festival Primavera', days: 1, location: 3, organizer: 'Municipio', producer: 'Productora Norte', client: 'Municipio' },
      { name: 'Fiesta de fin de año Banco Sur', days: 6, location: 1, organizer: 'Banco Sur', producer: 'Dalia Producciones', client: 'Banco Sur' },
      { name: 'Expo Tecnología', days: 13, location: 2, organizer: 'CámaraTec', producer: 'Expo Eventos', client: 'CámaraTec' },
      { name: 'Recital Noche de Verano', days: 26, location: 3, organizer: 'Sur Música', producer: 'Sur Música', client: 'Sur Música' },
    ],
    team: [
      { first: 'Lucía', last: 'Fernández', role: 'Coordinador de servicios', position: 'Coordinadora de servicios', area: 'Operaciones', app: true },
      { first: 'Martín', last: 'Sosa', role: 'Coordinador de depósito', position: 'Jefe de depósito', area: 'Depósito', app: true },
      { first: 'Julián', last: 'Gómez', role: 'Operador de depósito', position: 'Técnico de sonido', area: 'Depósito', app: true },
      { first: 'Carla', last: 'Pérez', role: 'Operador de depósito', position: 'Técnica de iluminación', area: 'Depósito', app: false },
      { first: 'Diego', last: 'Ramírez', role: 'Usuario común', position: 'Chofer', area: 'Logística', app: false },
    ],
  },
  {
    name: 'DEMO · Carpas del Plata',
    legalName: 'Carpas del Plata S.A. (demo)',
    plan: 'empresa',
    categories: [
      { code: 'CAR-10X10', name: 'Carpa 10x10 m', type: 'ESTRUCTURA', count: 6, value: 7800, weight: 350 },
      { code: 'CAR-06X06', name: 'Carpa 6x6 m', type: 'ESTRUCTURA', count: 10, value: 3400, weight: 160 },
      { code: 'TAR-MOD', name: 'Tarima modular 2x1 m', type: 'ESTRUCTURA', count: 40, value: 260, weight: 35 },
      { code: 'MES-PLE', name: 'Mesa plegable 1,80 m', type: 'MOBILIARIO', count: 60, value: 70, weight: 14 },
      { code: 'SIL-TIF', name: 'Silla Tiffany', type: 'MOBILIARIO', count: 120, value: 45, weight: 4 },
      { code: 'GEN-20K', name: 'Generador 20 kVA', type: 'ENERGIA', count: 4, value: 9500, weight: 480 },
      { code: 'HEL-EXH', name: 'Heladera exhibidora', type: 'GASTRONOMIA', count: 8, value: 1100, weight: 90 },
      { code: 'VAJ-X12', name: 'Juego de vajilla x12', type: 'GASTRONOMIA', count: 30, value: 90, weight: 9 },
      { code: 'BAU-VAJ', name: 'Baúl de vajilla x5 juegos', type: 'BAUL', count: 4, value: 120, weight: 15, container: true, holds: { code: 'VAJ-X12', each: 5 } },
    ],
    locations: [
      { name: 'Hipódromo de San Isidro', address: 'Av. Márquez 504', city: 'San Isidro', lat: -34.4808, lng: -58.5196 },
      { name: 'Estancia La Candelaria', address: 'Ruta 205 km 114', city: 'Lobos', lat: -35.1856, lng: -59.0957 },
      { name: 'Parque Tres de Febrero', address: 'Av. Infanta Isabel 110', city: 'CABA', lat: -34.5711, lng: -58.4170 },
    ],
    events: [
      { name: 'Casamiento Rodríguez–Paz', days: -18, location: 2, organizer: 'Familia Rodríguez', producer: 'Bodas Lindas', client: 'Familia Rodríguez' },
      { name: 'Feria gastronómica Sabores', days: -5, location: 3, organizer: 'Sabores BA', producer: 'Ferias del Sur', client: 'Sabores BA' },
      { name: 'Polo Cup', days: 2, location: 1, organizer: 'Club de Polo', producer: 'Ferias del Sur', client: 'Club de Polo' },
      { name: 'Evento corporativo Agro', days: 8, location: 2, organizer: 'AgroSur', producer: 'Dalia Producciones', client: 'AgroSur' },
      { name: 'Feria navideña', days: 15, location: 3, organizer: 'Municipio', producer: 'Ferias del Sur', client: 'Municipio' },
      { name: 'Casamiento Gómez–Ruiz', days: 30, location: 2, organizer: 'Familia Gómez', producer: 'Bodas Lindas', client: 'Familia Gómez' },
    ],
    team: [
      { first: 'Sofía', last: 'Martínez', role: 'Coordinador de servicios', position: 'Coordinadora de eventos', area: 'Operaciones', app: true },
      { first: 'Pablo', last: 'Herrera', role: 'Coordinador de depósito', position: 'Encargado de depósito', area: 'Depósito', app: true },
      { first: 'Nicolás', last: 'Vega', role: 'Operador de depósito', position: 'Armador', area: 'Montaje', app: true },
      { first: 'Ana', last: 'López', role: 'Operador de depósito', position: 'Armadora', area: 'Montaje', app: false },
      { first: 'Ramiro', last: 'Díaz', role: 'Usuario común', position: 'Chofer', area: 'Logística', app: false },
      { first: 'Valentina', last: 'Ruiz', role: 'Asistente de usuarios', position: 'Administración', area: 'Administración', app: true },
    ],
  },
];

/** Etapa de cada orden según el evento (índice) y cuántos ítems lleva de cada categoría. */
const ORDERS: { event: number; status: S; take: Record<number, number> }[] = [
  { event: 0, status: S.Disassembled, take: { 0: 8, 2: 4, 7: 10 } },
  { event: 1, status: S.UnderReview, take: { 1: 4, 4: 1, 5: 4, 7: 8 } },
  { event: 2, status: S.Delivered, take: { 0: 6, 2: 4, 3: 2, 7: 12 } },
  { event: 2, status: S.Dispatched, take: { 6: 12, 4: 1 } },
  { event: 3, status: S.Ready, take: { 1: 4, 3: 2, 5: 4 } },
  { event: 3, status: S.InProcess, take: { 0: 4, 6: 8 } },
  { event: 4, status: S.Approved, take: { 2: 2, 4: 1 } },
  { event: 5, status: S.InReview, take: { 1: 2, 3: 2 } },
  { event: 5, status: S.Created, take: {} },
];

const atNoon = (ymd: string) => new Date(`${ymd}T15:00:00Z`); // 12:00 en Argentina
const jitter = (lat: number, meters: number) => lat + (Math.random() - 0.5) * (meters / 55_000);

const seed = async (profile: Profile, t: Transaction) => {
  const today = todayAR();
  const plan = getPlan(profile.plan);
  const company = await Company.create(
    {
      name: profile.name,
      legalName: profile.legalName,
      cuit: null,
      email: null,
      plan: plan.id,
      monthlyPriceUsd: plan.priceUsd,
      status: 'active',
      isDemo: true,
      // Al día por un año: la demo no se bloquea mientras la usás.
      paidUntil: addDays(today, 365),
    } as never,
    { transaction: t },
  );
  await cloneTemplateRoles(company.id, t);
  const roles = await Role.findAll({ where: { companyId: company.id }, transaction: t });
  const roleId = (name: string) => roles.find((r) => r.roleName === name)?.id ?? env.adminRoleId;

  // Equipo: quien entra a la app necesita email; se usa el dominio reservado .invalid (no recibe correo) y,
  // además, las empresas demo no mandan mails. Los que entran a la app comparten contraseña.
  const password = generateTemporaryPassword();
  const hash = await hashPassword(password);
  const base = `demo${company.id}`;
  const fakeEmail = (username: string) => `${username}@eventbox-demo.invalid`;
  const admin = await User.create(
    { companyId: company.id, username: `${base}.admin`, email: fakeEmail(`${base}.admin`), firstname: 'Admin', lastname: 'Demo', password: hash, mustChangePassword: false, roleId: env.adminRoleId, access: 'app' } as never,
    { transaction: t },
  );
  const team: User[] = [];
  for (const p of profile.team) {
    const username = `${base}.${p.first.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}`;
    const u = await User.create(
      {
        companyId: company.id,
        username,
        email: p.app ? fakeEmail(username) : null,
        firstname: p.first,
        lastname: p.last,
        password: hash,
        mustChangePassword: false,
        roleId: roleId(p.role),
        access: p.app ? 'app' : 'none',
      } as never,
      { transaction: t },
    );
    await Employee.create({ companyId: company.id, userId: u.id, position: p.position, area: p.area, startDate: addDays(today, -400), isActive: true } as never, { transaction: t });
    team.push(u);
  }

  // Inventario: categorías e ítems; los contenedores llevan contenido fijo.
  const itemsByCat: Item[][] = [];
  const cats: Category[] = [];
  for (const c of profile.categories) {
    const cat = await Category.create(
      { companyId: company.id, code: c.code, name: c.name, description: null, type: c.type, unity: '-', value: c.value, weight: c.weight, isStorable: !c.container, isContainer: !!c.container, isActive: true } as never,
      { transaction: t },
    );
    cats.push(cat);
    const items = await Item.bulkCreate(
      Array.from({ length: c.count }, (_, i) => ({ companyId: company.id, code: `${c.code}-${String(i + 1).padStart(3, '0')}`, isActive: true, uses: Math.floor(Math.random() * 40), categoryId: cat.id })),
      { transaction: t, returning: true },
    );
    itemsByCat.push(items);
  }
  // Contenido fijo de los contenedores: se toma del final de su categoría (lo libre queda al principio).
  const stores: { itemIdParent: number; itemIdChild: number }[] = [];
  profile.categories.forEach((c, ci) => {
    if (!c.holds) return;
    const source = itemsByCat[profile.categories.findIndex((x) => x.code === c.holds!.code)];
    let next = source.length - 1;
    for (const box of itemsByCat[ci]) {
      for (let k = 0; k < c.holds.each && next >= 0; k++, next--) stores.push({ itemIdParent: box.id, itemIdChild: source[next].id });
    }
  });
  if (stores.length) await StoreItem.bulkCreate(stores, { transaction: t });
  const fixedChildren = new Set(stores.map((s) => s.itemIdChild));

  // Lugares y eventos.
  const locations = [];
  for (const l of profile.locations) {
    locations.push(await Location.create({ companyId: company.id, locationName: l.name, address: l.address, city: l.city, country: 'Argentina', lat: l.lat, lng: l.lng } as never, { transaction: t }));
  }
  const events = [];
  for (const e of profile.events) {
    events.push(
      await Event.create(
        { companyId: company.id, eventName: e.name, dateEvent: atNoon(addDays(today, e.days)), locationId: locations[e.location - 1].id, organizer: e.organizer, producer: e.producer, finalClient: e.client } as never,
        { transaction: t },
      ),
    );
  }

  // Órdenes en todas las etapas, con ítems libres distintos (el depósito no reparte dos veces lo mismo).
  const cursor = itemsByCat.map(() => 0);
  const coord = team[0];
  const deposit = team[1];
  let orders = 0;
  for (const o of ORDERS) {
    const ev = events[o.event];
    const evSpec = profile.events[o.event];
    const created = addDays(today, Math.min(evSpec.days - 12, -1));
    const order = await ServiceOrder.create(
      {
        companyId: company.id,
        eventId: ev.id,
        orderedBy: coord.id,
        checkedBy: [S.Created, S.InReview].includes(o.status) ? null : admin.id,
        deployedBy: [S.Ready, S.Dispatched, S.Delivered, S.Returning, S.Received, S.UnderReview, S.Disassembled].includes(o.status) ? deposit.id : null,
        logisticsBy: [S.Dispatched, S.Delivered, S.Disassembled, S.UnderReview].includes(o.status) ? team[team.length - 1].id : null,
        receptionBy: [S.UnderReview, S.Disassembled].includes(o.status) ? deposit.id : null,
        createdDate: created,
        assemblyDate: atNoon(addDays(today, evSpec.days - 1)),
        disassemblyDate: atNoon(addDays(today, evSpec.days + 1)),
        status: o.status,
        observations: o.status === S.Created ? 'Borrador: falta definir el material.' : null,
      } as never,
      { transaction: t },
    );
    orders++;
    const active = o.status !== S.Disassembled;
    const rows: { serviceOrderId: number; itemId: number; isActive: boolean }[] = [];
    for (const [catIdx, qty] of Object.entries(o.take)) {
      const ci = Number(catIdx);
      const pool = itemsByCat[ci]?.filter((it) => !fixedChildren.has(it.id)) ?? [];
      for (let k = 0; k < qty && cursor[ci] < pool.length; k++) rows.push({ serviceOrderId: order.id, itemId: pool[cursor[ci]++].id, isActive: active });
    }
    // Una orden desarmada libera sus ítems: los próximos pueden volver a usarlos.
    if (!active) Object.keys(o.take).forEach((ci) => (cursor[Number(ci)] = 0));
    if (rows.length) await ServiceOrderItem.bulkCreate(rows, { transaction: t });

    // Fichajes con GPS en el lugar del evento para lo que ya llegó.
    const loc = profile.locations[evSpec.location - 1];
    const checkins = [];
    if ([S.Delivered, S.UnderReview, S.Disassembled].includes(o.status)) {
      checkins.push({ kind: 'in', at: atNoon(addDays(today, Math.min(evSpec.days, 0))) });
    }
    if ([S.UnderReview, S.Disassembled].includes(o.status)) checkins.push({ kind: 'out', at: atNoon(addDays(today, Math.min(evSpec.days + 1, 0))) });
    for (const c of checkins) {
      await CheckIn.create(
        { companyId: company.id, serviceOrderId: order.id, userId: team[2].id, kind: c.kind, lat: jitter(loc.lat, 60), lng: jitter(loc.lng, 60), accuracy: 12, distanceM: Math.round(20 + Math.random() * 60), onSite: true, note: null, createdAt: c.at } as never,
        { transaction: t },
      );
    }
  }

  return {
    company,
    login: { username: admin.username, password },
    team: team.filter((_, i) => profile.team[i].app).map((u) => u.username),
    counts: { items: itemsByCat.reduce((s, l) => s + l.length, 0), categories: cats.length, events: events.length, orders, users: team.length + 1 },
  };
};

/** Crea la siguiente empresa demo (alterna entre los perfiles). Devuelve el usuario y la contraseña del admin. */
export const createDemoCompany = async () => {
  const existing = await Company.count({ where: { isDemo: true } as never });
  const profile = PROFILES[existing % PROFILES.length];
  const round = Math.floor(existing / PROFILES.length);
  const named = round ? { ...profile, name: `${profile.name} ${round + 1}` } : profile;
  return sequelize.transaction((t) => seed(named, t));
};
