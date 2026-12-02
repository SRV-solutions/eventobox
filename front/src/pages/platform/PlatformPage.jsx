import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import BugReportOutlined from '@mui/icons-material/BugReportOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import QueryStatsOutlined from '@mui/icons-material/QueryStatsOutlined';
import ScienceOutlined from '@mui/icons-material/ScienceOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import EditOutlined from '@mui/icons-material/EditOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import FormDialog from '../../components/FormDialog';
import { PLAN_OPTIONS } from '../../lib/plans';
import PasswordField from '../../components/PasswordField';
import { EmptyState, ErrorState, Loading, PageHeader, StatTile } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useFeedback } from '../../context/FeedbackContext';
import { useLoader } from '../../hooks/useLoader';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { ACCESS_STATE, formatArs, formatUsd } from '../../lib/money';
import { BRAND } from '../../theme';
import CompanyForm from '../billing/CompanyForm';
import ChargesCard from './ChargesCard';
import DeleteCompanyDialog from './DeleteCompanyDialog';
import { EMPTY_COMPANY } from '../billing/companyDefaults';

const EMPTY_ADMIN = { firstname: '', lastname: '', username: '', email: '', password: '' };

const NewCompanyDialog = ({ open, onClose, onCreated }) => {
  const { notify, confirm } = useFeedback();
  const [company, setCompany] = useState(EMPTY_COMPANY);
  const [admin, setAdmin] = useState(EMPTY_ADMIN);
  const [plan, setPlan] = useState('profesional');
  const [price, setPrice] = useState(1200);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const setA = (field) => (e) => setAdmin((a) => ({ ...a, [field]: e.target.value }));
  const valid = company.name.trim() && admin.username.trim() && admin.email.trim() && (!admin.password || admin.password.length >= 8);

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const { data } = await api.post('/platform/companies', { ...company, plan, monthlyPriceUsd: price, admin });
      notify(
        data.mailed
          ? `${data.name} creada. Le mandamos a ${admin.email} el usuario ${admin.username} y la contraseña temporal.`
          : `${data.name} creada, pero no se pudo mandar el mail: pasale la contraseña al administrador.`,
        data.mailed ? 'success' : 'warning',
      );
      setCompany(EMPTY_COMPANY);
      setAdmin(EMPTY_ADMIN);
      onCreated(data);
      if (data.temporaryPassword) {
        await confirm({
          title: `Contraseña temporal de ${data.name}`,
          message: `Usuario: ${admin.username}
Contraseña temporal: ${data.temporaryPassword}

No se pudo mandar el mail. Copiala ahora: no se vuelve a mostrar. La cambia al entrar.`,
          confirmLabel: 'Listo',
        });
      }
    } catch (err) {
      setErrors(fieldErrors(err));
      notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog open={open} onClose={onClose} title="Nueva empresa" onSubmit={save} saving={saving} disabled={!valid} submitLabel="Crear empresa" maxWidth="md">
      <CompanyForm value={company} onChange={setCompany} errors={errors} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField
          select
          label="Plan"
          value={plan}
          onChange={(e) => {
            const p = PLAN_OPTIONS.find((o) => o.id === e.target.value);
            setPlan(p.id);
            setPrice(p.priceUsd);
          }}
          sx={{ minWidth: 240 }}
        >
          {PLAN_OPTIONS.map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.name} · USD {p.priceUsd} · {p.maxUsers} usuarios
            </MenuItem>
          ))}
        </TextField>
        <TextField
          type="number"
          label="Precio mensual (USD)"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          inputProps={{ min: 0 }}
          helperText="El del plan, o uno especial. Se cobra al dólar blue y arranca con días de prueba."
          sx={{ maxWidth: 320 }}
        />
      </Stack>
      <Typography variant="h6">Administrador de la empresa</Typography>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}>
          <TextField fullWidth label="Nombre" value={admin.firstname} onChange={setA('firstname')} />
        </Grid>
        <Grid item xs={12} sm={6}>
          <TextField fullWidth label="Apellido" value={admin.lastname} onChange={setA('lastname')} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <TextField fullWidth label="Usuario" value={admin.username} onChange={setA('username')} required error={!!errors.username} helperText={errors.username} autoComplete="off" />
        </Grid>
        <Grid item xs={12} sm={4}>
          <TextField fullWidth type="email" label="Email" value={admin.email} onChange={setA('email')} required error={!!errors.email} helperText={errors.email} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <PasswordField
            fullWidth
            label="Contraseña temporal"
            value={admin.password}
            onChange={setA('password')}
            autoComplete="new-password"
            error={!!errors.password}
            helperText={errors.password || 'Opcional (mínimo 8). Vacía, la generamos. Le llega por mail.'}
          />
        </Grid>
      </Grid>
    </FormDialog>
  );
};

/** Manda un mail de prueba y muestra el motivo exacto si Resend lo rechaza (dominio sin verificar, remitente mal escrito…). */
const EmailTestDialog = ({ open, onClose }) => {
  const { user } = useAuth();
  const [to, setTo] = useState('');
  const [result, setResult] = useState(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const { data } = await api.post('/platform/email-test', { to: to.trim() || undefined });
      setResult(data);
    } catch (err) {
      setResult({ ok: false, error: errorMessage(err) });
    } finally {
      setSending(false);
    }
  };
  const close = () => {
    setResult(null);
    onClose();
  };

  return (
    <FormDialog open={open} onClose={close} title="Probar mail" onSubmit={send} saving={sending} submitLabel="Mandar prueba" maxWidth="xs">
      <TextField type="email" label="Mandar a" value={to} onChange={(e) => setTo(e.target.value)} placeholder={user?.email || 'tu@email.com'} helperText="Vacío: a tu email." />
      {result &&
        (result.ok ? (
          <Alert severity="success">
            Resend aceptó el mail para {result.to}. Si no aparece en unos minutos, revisá spam. Remitente: {result.from}
          </Alert>
        ) : (
          <Alert severity="error">
            {result.error}
            {result.from && (
              <Typography variant="caption" component="div" sx={{ mt: 0.5 }}>
                Remitente configurado (EMAIL_FROM): {result.from}
              </Typography>
            )}
          </Alert>
        ))}
    </FormDialog>
  );
};

/** Cómo viene el cobro del mes de una empresa. */
const ChargeChip = ({ charge }) => {
  if (!charge) return <Typography variant="body2" color="text.disabled">—</Typography>;
  if (charge.status === 'approved') return <Chip size="small" color="success" variant="outlined" label="Pagado" />;
  return (
    <Chip
      size="small"
      color={charge.invoice === 'failed' ? 'error' : 'warning'}
      variant="outlined"
      label={`Pendiente ${formatArs(charge.amountArs)}${charge.invoice === 'failed' ? ' · factura con error' : ''}`}
    />
  );
};

const FILTERS = [
  ['all', 'Todas'],
  ['real', 'Solo reales (sin demo)'],
  ['demo', 'Solo demo'],
  ['active', 'Al día o en gracia'],
  ['blocked', 'Bloqueadas o suspendidas'],
];

/** Usuario y contraseña de la empresa demo recién creada (se muestran una sola vez; no sale ningún mail). */
const DemoCreatedDialog = ({ demo, onClose, onOpen }) => {
  const { notify } = useFeedback();
  const copy = (text) => navigator.clipboard?.writeText(text).then(() => notify('Copiado.'));
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{demo.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            Lista para probar: {demo.counts.items} ítems en {demo.counts.categories} categorías, {demo.counts.events} eventos, {demo.counts.orders} órdenes en todas las etapas y{' '}
            {demo.counts.users} personas. No se cobra, no se factura y no manda mails.
          </Typography>
          <Alert severity="info">Guardá la contraseña: no se vuelve a mostrar. Si la perdés, la blanqueás desde la ficha de la empresa.</Alert>
          {[
            ['Usuario (administrador)', demo.login.username],
            ['Contraseña', demo.login.password],
          ].map(([label, value]) => (
            <Stack key={label} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <div>
                <Typography variant="caption" color="text.secondary">
                  {label}
                </Typography>
                <Typography sx={{ fontWeight: 800, fontFamily: 'ui-monospace, monospace' }}>{value}</Typography>
              </div>
              <Button size="small" startIcon={<ContentCopyOutlined />} onClick={() => copy(value)}>
                Copiar
              </Button>
            </Stack>
          ))}
          {demo.team.length > 0 && (
            <Typography variant="caption" color="text.secondary">
              Con la misma contraseña también entran: {demo.team.join(', ')} (cada uno con su rol).
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} color="inherit">
          Cerrar
        </Button>
        <Button variant="contained" onClick={onOpen}>
          Ver la empresa
        </Button>
      </DialogActions>
    </Dialog>
  );
};

const PlatformPage = () => {
  const navigate = useNavigate();
  const { notify, confirm } = useFeedback();
  const [creating, setCreating] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [demo, setDemo] = useState(null);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  const createDemo = async () => {
    const ok = await confirm({
      title: 'Crear empresa demo',
      message:
        'Se crea una empresa de prueba con inventario, contenedores, eventos, órdenes en todas las etapas, equipo y fichajes. Queda marcada DEMO: no se cobra, no se factura en ARCA, no manda ningún mail y no cuenta en los ingresos.',
      confirmLabel: 'Crear demo',
    });
    if (!ok) return;
    setCreatingDemo(true);
    try {
      const { data: created } = await api.post('/platform/demo-companies');
      setDemo(created);
      reload();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setCreatingDemo(false);
    }
  };
  const { data, loading, error, reload } = useLoader(async () => {
    const [overview, companies] = await Promise.all([api.get('/platform/overview').then((r) => r.data), api.get('/platform/companies').then((r) => r.data)]);
    return { overview, companies };
  }, []);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const { overview, companies } = data;
  // Búsqueda (nombre, razón social o CUIT, sin tildes) y filtro por estado.
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = norm(search.trim());
  const shown = companies.filter((c) => {
    if (q && ![c.name, c.legalName, c.cuit].some((v) => norm(v).includes(q))) return false;
    const state = c.subscription.state;
    if (filter === 'real') return !c.isDemo;
    if (filter === 'demo') return c.isDemo;
    if (filter === 'active') return state === 'active' || state === 'grace';
    if (filter === 'blocked') return state === 'blocked' || state === 'suspended';
    return true;
  });

  return (
    <>
      <PageHeader
        overline="SRV"
        title="Panel de la plataforma"
        subtitle="Empresas que usan Event Box, sus suscripciones y la facturación."
        actions={
          <>
            <Button variant="outlined" startIcon={<QueryStatsOutlined />} onClick={() => navigate('/analytics')}>
              Analíticas
            </Button>
            <Button variant="outlined" startIcon={<BugReportOutlined />} onClick={() => navigate('/platform/feedback')}>
              Reportes{overview.openFeedback ? ` (${overview.openFeedback})` : ''}
            </Button>
            <Button variant="outlined" color="secondary" startIcon={<ScienceOutlined />} onClick={createDemo} disabled={creatingDemo}>
              {creatingDemo ? 'Creando demo…' : 'Crear empresa demo'}
            </Button>
            <Button variant="contained" startIcon={<Add />} onClick={() => setCreating(true)}>
              Nueva empresa
            </Button>
          </>
        }
      />

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}>
          <StatTile
            label="Empresas"
            value={overview.companies}
            hint={`${overview.byState.active} al día · ${overview.byState.grace} en gracia${overview.demoCompanies ? ` · ${overview.demoCompanies} demo aparte` : ''}`}
          />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatTile label="Bloqueadas / suspendidas" value={overview.byState.blocked + overview.byState.suspended} accent={overview.byState.blocked ? BRAND.orange : undefined} />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatTile label="Ingreso mensual" value={formatUsd(overview.mrrUsd)} hint={overview.mrrArs ? `≈ ${formatArs(overview.mrrArs)}` : undefined} />
        </Grid>
        <Grid item xs={6} md={3}>
          <StatTile label="Cobrado (30 días)" value={formatArs(overview.collectedLast30DaysArs)} hint={overview.rate ? `Blue ${formatArs(overview.rate.sell)}` : 'Sin cotización'} />
        </Grid>
      </Grid>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 3 }}>
        <Chip
          variant="outlined"
          color={overview.integrations.mercadoPago ? 'success' : 'default'}
          label={`Mercado Pago: ${overview.integrations.mercadoPago ? 'conectado' : 'sin configurar'}`}
        />
        <Chip
          variant="outlined"
          color={overview.integrations.arca ? (overview.integrations.arcaProduction ? 'success' : 'warning') : 'default'}
          label={`ARCA: ${overview.integrations.arca ? (overview.integrations.arcaProduction ? 'producción' : 'homologación (pruebas)') : 'sin configurar'}`}
        />
        <Chip
          variant="outlined"
          color={overview.integrations.r2 ? 'success' : 'warning'}
          label={`Archivos: ${overview.integrations.r2 ? 'Cloudflare R2' : 'disco local (solo desarrollo)'}`}
        />
        <Chip
          variant="outlined"
          color={overview.integrations.email ? 'success' : 'default'}
          label={`Mails (Resend): ${overview.integrations.email ? 'conectado' : 'sin configurar'}`}
        />
        <Chip variant="outlined" icon={<MailOutlined />} label="Probar mail" onClick={() => setTestingEmail(true)} />
      </Stack>
      <EmailTestDialog open={testingEmail} onClose={() => setTestingEmail(false)} />

      <ChargesCard overview={overview} onChanged={reload} />

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5 }}>
        <TextField
          size="small"
          placeholder="Buscar empresa, razón social o CUIT"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ flex: 1, maxWidth: { sm: 420 } }}
          InputProps={{ startAdornment: <SearchOutlined fontSize="small" sx={{ mr: 1, color: 'text.disabled' }} /> }}
        />
        <TextField select size="small" label="Mostrar" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ minWidth: 200 }}>
          {FILTERS.map(([value, label]) => (
            <MenuItem key={value} value={value}>
              {label}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ minWidth: 860 }}>
          <TableHead>
            <TableRow>
              <TableCell>Empresa</TableCell>
              <TableCell>Estado</TableCell>
              <TableCell>Paga hasta</TableCell>
              <TableCell>Abono del mes</TableCell>
              <TableCell>Plan</TableCell>
              <TableCell align="right">Usuarios</TableCell>
              <TableCell align="right">Ítems</TableCell>
              <TableCell align="right">Órdenes activas</TableCell>
              <TableCell align="right">Acciones</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((c) => (
              <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/platform/companies/${c.id}`)}>
                <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {c.name}
                    </Typography>
                    {c.isDemo && <Chip size="small" label="DEMO" variant="outlined" color="secondary" />}
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {c.isDemo ? 'Empresa de prueba: sin cobros ni mails' : c.cuit ? `CUIT ${c.cuit}` : 'Sin CUIT'}
                  </Typography>
                </TableCell>
                <TableCell>
                  {c.subscription.manualUntil ? (
                    <Chip size="small" label={`Desbloqueada a mano hasta el ${formatDate(c.subscription.manualUntil)}`} color="info" variant="outlined" />
                  ) : (
                    <Chip size="small" label={ACCESS_STATE[c.subscription.state].label} color={ACCESS_STATE[c.subscription.state].color} variant="outlined" />
                  )}
                </TableCell>
                <TableCell>{formatDate(c.paidUntil)}</TableCell>
                <TableCell>
                  <ChargeChip charge={c.charge} />
                </TableCell>
                <TableCell>
                  {PLAN_OPTIONS.find((p) => p.id === c.plan)?.name ?? c.plan} · {formatUsd(c.monthlyPriceUsd)}
                </TableCell>
                <TableCell align="right">{c.userCount}</TableCell>
                <TableCell align="right">{Number(c.itemCount).toLocaleString('es-AR')}</TableCell>
                <TableCell align="right">{c.activeOrderCount}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                  <Tooltip title="Ver ficha">
                    <IconButton size="small" onClick={() => navigate(`/platform/companies/${c.id}`)}>
                      <VisibilityOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Editar">
                    <IconButton size="small" onClick={() => navigate(`/platform/companies/${c.id}?editar=1`)}>
                      <EditOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Borrar">
                    <IconButton size="small" color="error" onClick={() => setDeleting(c)}>
                      <DeleteOutline fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!companies.length && <EmptyState title="Todavía no hay empresas" description="Creá la primera con su administrador." />}
        {!!companies.length && !shown.length && <EmptyState title="Ninguna empresa coincide" description="Probá con otra búsqueda o filtro." />}
      </TableContainer>
      {deleting && (
        <DeleteCompanyDialog
          company={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            reload();
          }}
        />
      )}

      {demo && <DemoCreatedDialog demo={demo} onClose={() => setDemo(null)} onOpen={() => navigate(`/platform/companies/${demo.id}`)} />}
      <NewCompanyDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(c) => {
          setCreating(false);
          navigate(`/platform/companies/${c.id}`);
        }}
      />
    </>
  );
};

export default PlatformPage;
