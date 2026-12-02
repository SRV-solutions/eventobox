import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Chip,
  FormControlLabel,
  Grid,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { BarList, ColumnChart, LineChart } from '../../components/charts';
import { EmptyState, ErrorState, Loading, PageHeader, StatTile } from '../../components/ui';
import { useLoader } from '../../hooks/useLoader';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { ACCESS_STATE, formatArs, formatUsd } from '../../lib/money';

const n = (v) => Number(v || 0).toLocaleString('es-AR');
const dayLabel = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const monthLabel = (ym) => new Date(`${ym}-01T12:00:00`).toLocaleDateString('es-AR', { month: 'short' }).replace('.', '');
const monthLong = (ym) => new Date(`${ym}-01T12:00:00`).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

/** "hace 5 min", "hace 3 h", "hace 2 días" o la fecha. */
const ago = (iso) => {
  if (!iso) return 'Nunca';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 60) return `hace ${Math.max(mins, 1)} min`;
  if (mins < 24 * 60) return `hace ${Math.round(mins / 60)} h`;
  const days = Math.round(mins / 1440);
  return days <= 30 ? `hace ${days} ${days === 1 ? 'día' : 'días'}` : formatDate(iso);
};

const Card = ({ title, subtitle, children }) => (
  <Paper variant="outlined" sx={{ p: 2.5, height: '100%' }}>
    <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
      {title}
    </Typography>
    {subtitle && (
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {subtitle}
      </Typography>
    )}
    {children}
  </Paper>
);

// Columnas de la tabla de empresas: [clave, título, cómo se muestra, alinear a la derecha].
const COLUMNS = [
  ['people', 'Personas activas', (c) => `${n(c.people)} de ${n(c.usersWithLogin)}`, true],
  ['logins', 'Ingresos', (c) => n(c.logins), true],
  ['changes', 'Cambios', (c) => n(c.changes), true],
  ['lastActivity', 'Última actividad', (c) => ago(c.lastActivity), false],
  ['activeOrders', 'Órdenes activas', (c) => n(c.activeOrders), true],
  ['ordersCreated', 'Órdenes nuevas', (c) => n(c.ordersCreated), true],
  ['upcomingEvents', 'Eventos próximos', (c) => n(c.upcomingEvents), true],
  ['checkins', 'Fichajes', (c) => (c.checkins ? `${n(c.checkins)} (${Math.round((c.checkinsOnSite / c.checkins) * 100)}% en el lugar)` : '0'), true],
  ['payslips', 'Recibos', (c) => (c.payslips ? `${n(c.payslipsSigned)}/${n(c.payslips)} firmados` : '0'), true],
  ['documents', 'Documentos', (c) => n(c.documents), true],
  ['items', 'Ítems', (c) => n(c.items), true],
  ['priceUsd', 'Abono', (c) => (c.isDemo ? '—' : formatUsd(c.priceUsd)), true],
  ['collectedArs', 'Cobrado total', (c) => (c.isDemo ? '—' : formatArs(c.collectedArs)), true],
];

const AnalyticsPage = () => {
  const navigate = useNavigate();
  const [days, setDays] = useState(30);
  const [includeDemo, setIncludeDemo] = useState(false);
  const [sort, setSort] = useState({ key: 'changes', dir: 'desc' });
  const { data, loading, error, reload } = useLoader(
    () => api.get('/platform/analytics', { params: { days, demo: includeDemo ? 1 : 0 } }).then((r) => r.data),
    [days, includeDemo],
  );

  const companies = useMemo(() => {
    if (!data) return [];
    const val = (c) => (sort.key === 'lastActivity' ? (c.lastActivity ? new Date(c.lastActivity).getTime() : 0) : Number(c[sort.key]) || 0);
    return [...data.companies].sort((a, b) => (sort.dir === 'asc' ? val(a) - val(b) : val(b) - val(a)));
  }, [data, sort]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const { totals } = data;
  const period = `últimos ${data.days} días`;

  return (
    <>
      <PageHeader overline="SRV" title="Analíticas" subtitle="Qué pasa en cada empresa y en toda la plataforma. No cuenta lo que hacés vos desde el Panel SRV." />

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)} aria-label="Período">
          {[7, 30, 90].map((d) => (
            <ToggleButton key={d} value={d}>
              {d} días
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <FormControlLabel
          control={<Switch checked={includeDemo} onChange={(e) => setIncludeDemo(e.target.checked)} />}
          label={`Incluir empresas demo (${data.demoCount})`}
          disabled={!data.demoCount}
        />
        {loading && (
          <Typography variant="caption" color="text.secondary">
            Actualizando…
          </Typography>
        )}
      </Stack>

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={6} md={4} lg={2}>
          <StatTile label="Empresas activas" value={n(totals.companiesActive)} hint={`de ${n(totals.companies)}${totals.companiesBlocked ? ` · ${totals.companiesBlocked} bloqueadas` : ''}`} />
        </Grid>
        <Grid item xs={6} md={4} lg={2}>
          <StatTile label="Personas activas" value={n(totals.people)} hint={`de ${n(totals.users)} usuarios · ${period}`} />
        </Grid>
        <Grid item xs={6} md={4} lg={2}>
          <StatTile label="Cambios" value={n(totals.changes)} hint={`${n(totals.logins)} ingresos · ${period}`} />
        </Grid>
        <Grid item xs={6} md={4} lg={2}>
          <StatTile label="Órdenes activas" value={n(totals.activeOrders)} hint={`${n(totals.ordersCreated)} nuevas · ${period}`} />
        </Grid>
        <Grid item xs={6} md={4} lg={2}>
          <StatTile label="Ingreso mensual" value={formatUsd(totals.mrrUsd)} hint="Abonos de empresas activas" />
        </Grid>
        <Grid item xs={6} md={4} lg={2}>
          <StatTile label="Cobrado" value={formatArs(totals.collectedPeriodArs)} hint={totals.pendingArs ? `${formatArs(totals.pendingArs)} pendiente` : period} />
        </Grid>
      </Grid>

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} lg={8}>
          <Card title="Personas activas por día" subtitle="Personas distintas que entraron y que cargaron o cambiaron algo.">
            <LineChart
              data={data.daily}
              xKey="day"
              series={[
                { key: 'loggedIn', label: 'Entraron' },
                { key: 'changed', label: 'Hicieron cambios' },
              ]}
              formatX={dayLabel}
              formatTip={(d) => formatDate(d)}
              ariaLabel={`Personas activas por día, ${period}`}
            />
          </Card>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Card title="Qué se usa" subtitle={`Cambios por módulo · ${period}`}>
            <BarList data={data.modules.map((m) => ({ label: m.label, value: m.total }))} />
          </Card>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Card title="Cobrado por mes" subtitle="Pagos aprobados de empresas reales, en pesos.">
            <ColumnChart
              data={data.revenue}
              xKey="month"
              yKey="totalArs"
              formatX={monthLabel}
              formatY={(v) => (v >= 10000 ? `$ ${new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 }).format(v)}` : formatArs(v))}
              formatTip={(d) => (
                <>
                  <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', textTransform: 'capitalize' }}>
                    {monthLong(d.month)}
                  </Typography>
                  <Typography variant="caption" sx={{ display: 'block' }}>
                    {formatArs(d.totalArs)} · {d.payments} {d.payments === 1 ? 'pago' : 'pagos'}
                  </Typography>
                </>
              )}
              ariaLabel="Cobrado por mes, últimos 6 meses"
            />
          </Card>
        </Grid>
        <Grid item xs={12} lg={6}>
          <Card title="Uso de los módulos" subtitle={`En toda la plataforma · ${period}`}>
            <Grid container spacing={2}>
              {[
                ['Fichajes', n(totals.checkins)],
                ['Recibos subidos', n(totals.payslips)],
                ['Documentos subidos', n(totals.documents)],
                ['Órdenes nuevas', n(totals.ordersCreated)],
                ['Ingresos a la app', n(totals.logins)],
                ['Personas con usuario', n(totals.users)],
              ].map(([label, value]) => (
                <Grid item xs={6} sm={4} key={label}>
                  <Typography variant="caption" color="text.secondary">
                    {label}
                  </Typography>
                  <Typography sx={{ fontSize: 24, fontWeight: 800 }}>{value}</Typography>
                </Grid>
              ))}
            </Grid>
          </Card>
        </Grid>
      </Grid>

      <Typography variant="h6" sx={{ mb: 1.5 }}>
        Empresas
      </Typography>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ minWidth: 1300 }}>
          <TableHead>
            <TableRow>
              <TableCell>Empresa</TableCell>
              {COLUMNS.map(([key, label, , right]) => (
                <TableCell key={key} align={right ? 'right' : 'left'} sortDirection={sort.key === key ? sort.dir : false}>
                  <TableSortLabel
                    active={sort.key === key}
                    direction={sort.key === key ? sort.dir : 'desc'}
                    onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}
                  >
                    {label}
                  </TableSortLabel>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {companies.map((c) => {
              const state = c.manualUntil ? { label: 'Desbloqueada a mano', color: 'info' } : ACCESS_STATE[c.state];
              return (
                <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/platform/companies/${c.id}`)}>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {c.name}
                      </Typography>
                      {c.isDemo && <Chip size="small" label="DEMO" variant="outlined" color="secondary" />}
                    </Stack>
                    <Box>
                      <Chip size="small" variant="outlined" label={state.label} color={state.color} sx={{ mt: 0.5 }} />
                    </Box>
                  </TableCell>
                  {COLUMNS.map(([key, , render, right]) => (
                    <TableCell key={key} align={right ? 'right' : 'left'} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {render(c)}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!companies.length && <EmptyState title="Todavía no hay empresas" />}
      </TableContainer>
    </>
  );
};

export default AnalyticsPage;
