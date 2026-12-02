import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import AssignmentOutlined from '@mui/icons-material/AssignmentOutlined';
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined';
import CategoryOutlined from '@mui/icons-material/CategoryOutlined';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import GroupOutlined from '@mui/icons-material/GroupOutlined';
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined';
import ManageSearchOutlined from '@mui/icons-material/ManageSearchOutlined';
import AdminPanelSettingsOutlined from '@mui/icons-material/AdminPanelSettingsOutlined';
import QueryStatsOutlined from '@mui/icons-material/QueryStatsOutlined';
import EventOutlined from '@mui/icons-material/EventOutlined';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import BadgeOutlined from '@mui/icons-material/BadgeOutlined';
import ReceiptLongOutlined from '@mui/icons-material/ReceiptLongOutlined';
import WhereToVoteOutlined from '@mui/icons-material/WhereToVoteOutlined';
import InsightsOutlined from '@mui/icons-material/InsightsOutlined';

/**
 * Navegación principal.
 * - `perm`: [entidad, acción] necesaria (dentro de la empresa).
 * - `feature`: módulo del plan. Si la empresa no lo tiene, se muestra con candado.
 * - `admin` / `superAdmin`: solo el administrador de la empresa / el equipo de SRV.
 * - `employee`: cualquier persona de la empresa (ve sus recibos).
 * - `group`: categoría del menú lateral (desplegable). Sin categoría (Inicio) queda siempre a la vista.
 */
export const NAV = [
  { to: '/', label: 'Inicio', icon: DashboardOutlined, end: true },
  { to: '/service-orders', label: 'Órdenes de servicio', short: 'Órdenes', icon: AssignmentOutlined, perm: ['serviceOrders', 'read'], group: 'operacion' },
  { to: '/events', label: 'Eventos', icon: EventOutlined, perm: ['events', 'read'], group: 'operacion' },
  { to: '/checkin', label: 'Check-in / out', icon: WhereToVoteOutlined, perm: ['checkin', 'read'], feature: 'checkin', group: 'operacion' },
  { to: '/documents', label: 'Documentos', icon: DescriptionOutlined, perm: ['blueprints', 'read'], feature: 'blueprints', group: 'operacion' },
  { to: '/items', label: 'Stock', icon: Inventory2Outlined, perm: ['items', 'read'], group: 'deposito' },
  { to: '/categories', label: 'Categorías', icon: CategoryOutlined, perm: ['categories', 'read'], group: 'deposito' },
  { to: '/locations', label: 'Lugares', icon: PlaceOutlined, perm: ['locations', 'read'], group: 'deposito' },
  { to: '/team', label: 'Equipo', icon: GroupOutlined, perm: ['users', 'read'], group: 'equipo' },
  { to: '/payroll', label: 'Sueldos', icon: BadgeOutlined, perm: ['payroll', 'read'], feature: 'payroll', group: 'equipo' },
  { to: '/my-payslips', label: 'Mis recibos', icon: ReceiptLongOutlined, employee: true, feature: 'payroll', group: 'equipo' },
  { to: '/reports', label: 'Reportes', icon: InsightsOutlined, perm: ['reports', 'read'], feature: 'reports', group: 'gestion' },
  { to: '/billing', label: 'Mi empresa', icon: StorefrontOutlined, admin: true, group: 'gestion' },
  { to: '/platform', label: 'Panel SRV', icon: AdminPanelSettingsOutlined, superAdmin: true, group: 'srv' },
  { to: '/analytics', label: 'Analíticas', icon: QueryStatsOutlined, superAdmin: true, group: 'srv' },
  { to: '/audit', label: 'Auditoría', icon: ManageSearchOutlined, superAdmin: true, group: 'srv' },
];

/** Categorías del menú lateral, en orden. Se despliegan y pliegan; la de la pantalla actual siempre queda abierta. */
export const NAV_GROUPS = [
  { key: 'operacion', label: 'Operación' },
  { key: 'deposito', label: 'Depósito' },
  { key: 'equipo', label: 'Equipo' },
  { key: 'gestion', label: 'Gestión' },
  { key: 'srv', label: 'SRV' },
];

/** Con estas secciones o menos, el menú se muestra plano (sin categorías). */
export const FLAT_NAV_MAX = 7;

/**
 * Qué entradas ve cada usuario y en qué estado:
 * - `locked`: el plan no incluye el módulo (se muestra con candado, para que sepan que existe).
 * - `soon`: el módulo está contratado pero en desarrollo.
 */
export const visibleNav = ({ can, isAdmin, isSuperAdmin, hasAccess, hasFeature, inDevelopment, user }) =>
  NAV.filter((n) => {
    if (n.superAdmin) return isSuperAdmin;
    if (n.admin) return isAdmin;
    if (!hasAccess) return false;
    // Todo usuario de la empresa es parte del personal: ve sus recibos si el plan tiene sueldos.
    if (n.employee) return !!user?.company && hasFeature(n.feature);
    return !n.perm || can(...n.perm);
  }).map((n) => ({
    ...n,
    locked: !!n.feature && !hasFeature(n.feature),
    soon: !!n.feature && hasFeature(n.feature) && inDevelopment(n.feature),
  }));
