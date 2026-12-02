import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Button,
  Chip,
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
import AddCardOutlined from '@mui/icons-material/AddCardOutlined';
import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined';
import PictureAsPdfOutlined from '@mui/icons-material/PictureAsPdfOutlined';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import HandshakeOutlined from '@mui/icons-material/HandshakeOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import LockOpenOutlined from '@mui/icons-material/LockOpenOutlined';
import LockResetOutlined from '@mui/icons-material/LockResetOutlined';
import FormDialog from '../../components/FormDialog';
import { EmptyState, ErrorState, Loading, PageHeader } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useFeedback } from '../../context/FeedbackContext';
import { useLoader } from '../../hooks/useLoader';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { formatDate, userName } from '../../lib/format';
import { downloadInvoice, voucherLabel } from '../../lib/invoices';
import { PLAN_OPTIONS } from '../../lib/plans';
import { ACCESS_STATE, PAYMENT_METHOD, PAYMENT_STATUS, formatArs, formatUsd, mailNoteFor, periodLabel, taxConditionLabel } from '../../lib/money';
import CompanyForm from '../billing/CompanyForm';
import DealDialog from './DealDialog';
import DeleteCompanyDialog from './DeleteCompanyDialog';
import { EMPTY_COMPANY } from '../billing/companyDefaults';

const Field = ({ label, value }) => (
  <Stack spacing={0.25}>
    <Typography variant="caption" color="text.disabled" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
      {label}
    </Typography>
    <Typography variant="body2" sx={{ fontWeight: 600 }}>
      {value || '—'}
    </Typography>
  </Stack>
);

const EditDialog = ({ company, onClose, onSaved }) => {
  const { notify } = useFeedback();
  const [form, setForm] = useState(() => ({
    ...EMPTY_COMPANY,
    ...Object.fromEntries(Object.entries(company).map(([k, v]) => [k, v ?? ''])),
  }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      // El logo lo maneja cada empresa (no se pisa uno recién subido) y el desbloqueo tiene su propio botón.
      // eslint-disable-next-line no-unused-vars
      const { logoUrl, accessUntil, ...data } = form;
      await api.patch(`/platform/companies/${company.id}`, { ...data, paidUntil: form.paidUntil || null });
      notify('Empresa actualizada.');
      onSaved();
    } catch (err) {
      setErrors(fieldErrors(err));
      notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog open onClose={onClose} title={`Editar ${company.name}`} onSubmit={save} saving={saving} disabled={!form.name.trim()} maxWidth="md">
      <CompanyForm value={form} onChange={setForm} errors={errors} />
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}>
          <TextField
            select
            fullWidth
            label="Plan"
            value={form.plan || 'profesional'}
            onChange={(e) => {
              const p = PLAN_OPTIONS.find((o) => o.id === e.target.value);
              setForm({ ...form, plan: p.id, monthlyPriceUsd: p.priceUsd });
            }}
          >
            {PLAN_OPTIONS.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name} · {p.maxUsers} usuarios
              </MenuItem>
            ))}
          </TextField>
        </Grid>
        <Grid item xs={12} sm={4}>
          <TextField
            fullWidth
            type="number"
            label="Precio mensual (USD)"
            value={form.monthlyPriceUsd}
            onChange={(e) => setForm({ ...form, monthlyPriceUsd: e.target.value })}
            inputProps={{ min: 0 }}
            helperText="El del plan, o uno especial"
          />
        </Grid>
        <Grid item xs={12} sm={4}>
          <TextField
            fullWidth
            type="date"
            label="Paga hasta"
            value={form.paidUntil}
            onChange={(e) => setForm({ ...form, paidUntil: e.target.value })}
            InputLabelProps={{ shrink: true }}
            helperText="Para extender una prueba o corregir a mano"
          />
        </Grid>
      </Grid>
    </FormDialog>
  );
};

// Último día del mes en curso, hora argentina (`YYYY-MM-DD`).
const todayAR = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });
const endOfMonth = (ymd) => new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** Desbloqueo manual: entra hasta una fecha aunque no haya pagado. Sin pagos, sin factura y sin mails. */
const UnblockDialog = ({ company, onClose, onSaved }) => {
  const { notify } = useFeedback();
  const today = todayAR();
  const [until, setUntil] = useState(company.subscription.manualUntil || endOfMonth(today));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/platform/companies/${company.id}`, { accessUntil: until });
      notify(`${company.name} desbloqueada hasta el ${formatDate(until)}. No se mandó ningún mail.`);
      onSaved();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog open onClose={onClose} title={`Desbloquear ${company.name}`} onSubmit={save} saving={saving} disabled={!until || until < today} maxWidth="xs">
      <Typography variant="body2" color="text.secondary">
        Entra normal hasta esa fecha aunque deba el abono. No registra ningún pago, no emite factura y no le manda ningún mail. Mientras
        esté desbloqueada no se le arma el cobro automático: si querés cobrarle, usá «Armar cobro» en esta ficha.
      </Typography>
      <TextField type="date" label="Puede entrar hasta" value={until} onChange={(e) => setUntil(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: today }} />
    </FormDialog>
  );
};

const PlatformCompanyPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [deleting, setDeleting] = useState(false);
  const { notify, confirm } = useFeedback();
  // Desde la lista del Panel SRV ("Editar") la ficha abre directo el formulario.
  const [editing, setEditing] = useState(() => searchParams.get('editar') === '1');
  const [unblocking, setUnblocking] = useState(false);
  const [dealing, setDealing] = useState(false);
  const [busy, setBusy] = useState(false);
  const { company: myCompany, refresh: refreshSession, user: me } = useAuth();
  const { data: company, loading, error, reload: reloadCompany } = useLoader(() => api.get(`/platform/companies/${id}`).then((r) => r.data), [id]);

  if (loading && !company) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reloadCompany} />;

  // Si es tu propia empresa (desbloquearla, registrar un pago…), también se actualiza tu sesión: sin
  // esto, el menú seguía como "bloqueada" hasta recargar la página.
  const reload = () => {
    reloadCompany();
    if (myCompany?.id === company.id) refreshSession().catch(() => {});
  };

  // Mes en curso (hora argentina) y su cobro por transferencia, si ya está armado.
  const currentPeriod = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).slice(0, 7);
  const hasCurrentCharge = company.payments.some((p) => p.period === currentPeriod && p.method === 'transfer');
  const monthPaid = !!company.paidUntil && company.paidUntil >= new Date(Date.UTC(Number(currentPeriod.slice(0, 4)), Number(currentPeriod.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const pendingCharge = company.payments.find((p) => p.status === 'pending' && p.method === 'transfer');
  const users = company.users ?? company.admins ?? [];
  const mailNote = mailNoteFor({ notifyCompanies: company.billingNotify?.companies, notifyCopyTo: company.billingNotify?.copyTo });
  const manualUntil = company.subscription.manualUntil;
  const canUnblock = company.status === 'active' && !manualUntil && ['blocked', 'grace'].includes(company.subscription.state);

  const removeUnblock = async () => {
    const ok = await confirm({
      title: `Quitar el desbloqueo de ${company.name}`,
      message: 'Vuelve a su estado según los pagos (si debe el abono, queda bloqueada). No se manda ningún mail.',
      confirmLabel: 'Quitar desbloqueo',
      danger: true,
    });
    if (ok) act(() => api.patch(`/platform/companies/${company.id}`, { accessUntil: null }), 'Desbloqueo quitado.');
  };

  const act = async (fn, success) => {
    setBusy(true);
    try {
      const { data } = await fn();
      notify(typeof success === 'function' ? success(data) : success);
      reload();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleSuspend = async () => {
    const suspend = company.status === 'active';
    const ok = await confirm({
      title: suspend ? `Suspender ${company.name}` : `Reactivar ${company.name}`,
      message: suspend ? 'Nadie de la empresa va a poder usar Event Box hasta que la reactives. No se borra nada.' : undefined,
      confirmLabel: suspend ? 'Suspender' : 'Reactivar',
      danger: suspend,
    });
    if (ok) act(() => api.patch(`/platform/companies/${company.id}`, { status: suspend ? 'suspended' : 'active' }), suspend ? 'Empresa suspendida.' : 'Empresa reactivada.');
  };

  const manualPayment = async () => {
    const ok = await confirm({
      title: 'Registrar pago manual',
      message: pendingCharge
        ? `Se confirma el cobro de ${periodLabel(pendingCharge.period)} ya armado (${formatArs(pendingCharge.amountArs)}, el monto de la factura). ${mailNote}`
        : `Se registra un mes pago al dólar blue de hoy (transferencia, efectivo…) y, si ARCA está configurado, se emite la factura. ${mailNote}`,
      confirmLabel: 'Registrar pago',
    });
    if (ok)
      act(
        () => api.post(`/platform/companies/${company.id}/payments`, { invoice: true }),
        (d) => `Pago registrado (${formatArs(d.payment.amountArs)}).${d.invoice ? (d.invoice.status === 'issued' ? ' Factura emitida.' : ` Factura con error: ${d.invoice.error}`) : ''}`,
      );
  };

  // Blanquear al administrador: contraseña temporal nueva por mail, con un botón para entrar directo.
  const resetAdminPassword = async (admin) => {
    const ok = await confirm({
      title: `Blanquear la contraseña de ${userName(admin)}`,
      message: company.isDemo
        ? 'Se genera una contraseña temporal y se muestra acá (es una empresa demo: no sale ningún mail). La contraseña actual deja de servir y al entrar elige una nueva.'
        : `Se genera una contraseña temporal y le llega por mail a ${admin.email || 'su email'}, con un botón para entrar directo. La contraseña actual deja de servir y al entrar elige una nueva.`,
      confirmLabel: 'Blanquear',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/platform/users/${admin.id}/reset-password`);
      notify(data.message, data.temporaryPassword ? 'warning' : 'success');
      if (data.temporaryPassword) {
        await confirm({
          title: `Contraseña temporal de ${userName(admin)}`,
          message: `Usuario: ${admin.username}
Contraseña temporal: ${data.temporaryPassword}

${data.message}
Copiala ahora: no se vuelve a mostrar.`,
          confirmLabel: 'Listo',
        });
      }
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  // Borrar una persona de la empresa (no al equipo de SRV, ni a vos, ni al único administrador activo).
  const removeUser = async (u) => {
    const ok = await confirm({
      title: `Borrar a ${userName(u)}`,
      message: `Se borra el usuario${u.username ? ` @${u.username}` : ''} de ${company.name} con su ficha laboral y sus recibos de sueldo. Las órdenes que creó quedan sin creador y el material a su cargo sin responsable. No se manda ningún mail y no se puede deshacer. Si solo querés que no entre, desactivalo desde Equipo.`,
      confirmLabel: 'Borrar usuario',
      danger: true,
    });
    if (ok) act(() => api.delete(`/platform/users/${u.id}`), (d) => d.message);
  };

  // Llegó la transferencia del cobro del mes: queda pago (y se factura si todavía no tenía factura).
  const approvePayment = async (p) => {
    const ok = await confirm({
      title: `Confirmar el pago de ${periodLabel(p.period)}`,
      message: `¿Llegó la transferencia de ${formatArs(p.amountArs)}? El mes queda pago. ${mailNote}`,
      confirmLabel: 'Llegó, confirmar',
    });
    if (ok)
      act(
        () => api.post(`/platform/payments/${p.id}/approve`),
        (d) => `Pago confirmado.${d.invoice ? (d.invoice.status === 'issued' ? ' Factura emitida.' : ` Factura con error: ${d.invoice.error}`) : ''}`,
      );
  };

  // Arma ya el cobro del mes de esta empresa (aunque esté en prueba): monto al blue de ahora, factura y aviso.
  const prepareCharge = async () => {
    const ok = await confirm({
      title: `Armar el cobro de ${periodLabel(currentPeriod)}`,
      message: `Se fija el monto al dólar blue de ahora y se emite la factura (si ARCA está activo). ${company.name} lo ve en Mi empresa. ${mailNote}`,
      confirmLabel: 'Armar cobro',
    });
    if (ok)
      act(
        () => api.post(`/platform/companies/${company.id}/charges`),
        (d) => `Cobro armado: ${formatArs(d.amountArs)}.${d.invoice === 'issued' ? ' Factura emitida.' : d.invoice === 'failed' ? ` Factura con error: ${d.invoiceError}` : ''}`,
      );
  };

  const state = manualUntil ? { label: `Desbloqueada a mano hasta el ${formatDate(manualUntil)}`, color: 'info' } : ACCESS_STATE[company.subscription.state];

  return (
    <>
      <PageHeader
        overline="Empresa"
        title={company.name}
        subtitle={<Chip size="small" label={state.label} color={state.color} sx={{ mt: 0.5 }} />}
        actions={
          <>
            <Button variant="outlined" startIcon={<EditOutlined />} onClick={() => setEditing(true)}>
              Editar
            </Button>
            <Button variant="outlined" color="secondary" startIcon={<HandshakeOutlined />} onClick={() => setDealing(true)}>
              Acuerdo especial
            </Button>
            {canUnblock && (
              <Button variant="outlined" color="success" startIcon={<LockOpenOutlined />} onClick={() => setUnblocking(true)} disabled={busy}>
                Desbloquear
              </Button>
            )}
            {manualUntil && (
              <Button variant="outlined" color="warning" startIcon={<LockOpenOutlined />} onClick={removeUnblock} disabled={busy}>
                Quitar desbloqueo
              </Button>
            )}
            <Button variant="outlined" color={company.status === 'active' ? 'error' : 'success'} onClick={toggleSuspend} disabled={busy}>
              {company.status === 'active' ? 'Suspender' : 'Reactivar'}
            </Button>
            <Button variant="outlined" color="error" startIcon={<DeleteOutline />} onClick={() => setDeleting(true)} disabled={busy}>
              Borrar
            </Button>
            {!company.isDemo && (
              <Button variant="contained" startIcon={<PaymentsOutlined />} onClick={manualPayment} disabled={busy}>
                Registrar pago
              </Button>
            )}
          </>
        }
      />

      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid item xs={12} md={4}>
          <Paper variant="outlined" sx={{ p: 2.5, height: '100%' }}>
            <Stack spacing={1.5}>
              <Field label="Razón social" value={company.legalName} />
              <Field label="CUIT" value={company.cuit} />
              <Field label="Condición IVA" value={taxConditionLabel(company.taxCondition)} />
              <Field label="Email" value={company.email} />
              <Field label="Teléfono · dirección" value={[company.phone, company.address].filter(Boolean).join(' · ')} />
            </Stack>
          </Paper>
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <Paper variant="outlined" sx={{ p: 2.5, height: '100%' }}>
            <Stack spacing={1.5}>
              <Field label="Plan y precio de lista" value={`${PLAN_OPTIONS.find((p) => p.id === company.plan)?.name ?? company.plan} · ${formatUsd(company.monthlyPriceUsd)} por mes`} />
              {company.effective?.deal && (
                <Stack spacing={0.25}>
                  <Typography variant="caption" color="text.disabled" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Acuerdo especial
                  </Typography>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Chip size="small" color={company.effective.deal.active ? 'secondary' : 'default'} label={company.effective.deal.active ? 'Vigente' : company.effective.deal.from && company.effective.deal.from > new Date().toISOString().slice(0, 10) ? 'Empieza más adelante' : 'Vencido'} />
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {formatUsd(company.effective.deal.priceUsd)} por mes · {company.effective.deal.features.length} módulos · {company.effective.deal.maxUsers} usuarios
                    </Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {company.effective.deal.from ? `Del ${formatDate(company.effective.deal.from)}` : 'Desde siempre'} {company.effective.deal.until ? `al ${formatDate(company.effective.deal.until)}` : '· sin vencimiento'}
                    {company.effective.deal.note ? ` · ${company.effective.deal.note}` : ''}
                  </Typography>
                </Stack>
              )}
              <Field label="Paga hasta" value={formatDate(company.paidUntil)} />
              {manualUntil && <Field label="Desbloqueada a mano hasta" value={formatDate(manualUntil)} />}
              <Field label="Se bloquea" value={company.subscription.blocksOn ? formatDate(company.subscription.blocksOn) : '—'} />
              <Field label="Cliente desde" value={formatDate(company.createdAt)} />
            </Stack>
          </Paper>
        </Grid>
        <Grid item xs={12} sm={6} md={4}>
          <Paper variant="outlined" sx={{ p: 2.5, height: '100%' }}>
            <Stack spacing={1.5}>
              <Field label="Usuarios" value={`${users.length} ${users.length === 1 ? 'persona' : 'personas'} · ${users.filter((u) => u.hasLogin).length} entran a la app`} />
              <Field label="Administradores" value={company.admins.map((a) => userName(a)).join(', ') || 'Sin administradores'} />
              <Typography variant="caption" color="text.secondary">
                Blanquear o borrar personas: en Usuarios, más abajo.
              </Typography>
            </Stack>
          </Paper>
        </Grid>
      </Grid>

      <Typography variant="h6" sx={{ mb: 1.5 }}>
        Usuarios
      </Typography>
      <TableContainer component={Paper} variant="outlined" sx={{ mb: 3 }}>
        <Table size="small" sx={{ minWidth: 760 }}>
          <TableHead>
            <TableRow>
              <TableCell>Persona</TableCell>
              <TableCell>Email</TableCell>
              <TableCell>Rol</TableCell>
              <TableCell>Acceso</TableCell>
              <TableCell>Último ingreso</TableCell>
              <TableCell align="right">Acciones</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {users.map((u) => {
              const accessChip = u.isSuperAdmin
                ? { label: 'Equipo SRV', color: 'secondary' }
                : u.disabled
                  ? { label: 'Desactivado', color: 'default' }
                  : u.access === 'none'
                    ? { label: 'Sin acceso a la app', color: 'default' }
                    : u.access === 'temporary'
                      ? { label: u.hasLogin ? `Temporal hasta ${formatDate(u.accessUntil)}` : 'Temporal vencido', color: u.hasLogin ? 'info' : 'default' }
                      : { label: 'Entra a la app', color: 'success' };
              const isMe = me?.id === u.id;
              return (
                <TableRow key={u.id} hover>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {userName(u)}
                      {isMe ? ' (vos)' : ''}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {u.username ? `@${u.username}` : 'Sin usuario'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color={u.email ? 'text.primary' : 'text.disabled'}>
                      {u.email || '—'}
                    </Typography>
                  </TableCell>
                  <TableCell>{u.roleName || '—'}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" label={accessChip.label} color={accessChip.color} />
                  </TableCell>
                  <TableCell>{u.lastLoginAt ? formatDate(u.lastLoginAt) : 'Nunca'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {u.hasLogin && u.username && !u.isSuperAdmin && !isMe && (
                      <Tooltip title="Blanquear contraseña">
                        <IconButton size="small" disabled={busy} onClick={() => resetAdminPassword(u)}>
                          <LockResetOutlined fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {!u.isSuperAdmin && !isMe && (
                      <Tooltip title="Borrar usuario">
                        <IconButton size="small" color="error" disabled={busy} onClick={() => removeUser(u)}>
                          <DeleteOutline fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!users.length && <EmptyState title="La empresa no tiene usuarios" />}
      </TableContainer>

      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{ mb: 1.5 }}>
        <Typography variant="h6">Pagos y facturas</Typography>
        {!hasCurrentCharge && !monthPaid && company.status === 'active' && (
          <Button size="small" variant="outlined" startIcon={<AddCardOutlined />} onClick={prepareCharge} disabled={busy}>
            Armar cobro de {periodLabel(currentPeriod)}
          </Button>
        )}
      </Stack>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ minWidth: 760 }}>
          <TableHead>
            <TableRow>
              <TableCell>Mes</TableCell>
              <TableCell>Medio</TableCell>
              <TableCell align="right">Monto</TableCell>
              <TableCell align="right">Dólar</TableCell>
              <TableCell>Estado</TableCell>
              <TableCell>Factura</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {company.payments.map((p) => {
              const inv = p.Invoice;
              const canInvoice = (p.status === 'approved' || (p.status === 'pending' && p.method === 'transfer')) && inv?.status !== 'issued';
              return (
                <TableRow key={p.id}>
                  <TableCell>
                    <Typography variant="body2" sx={{ textTransform: 'capitalize' }}>
                      {periodLabel(p.period)}
                    </Typography>
                    {p.status === 'pending' && p.dueDate && (
                      <Typography variant="caption" color="text.secondary">
                        Vence el {formatDate(p.dueDate)}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{PAYMENT_METHOD[p.method] ?? p.method}</TableCell>
                  <TableCell align="right">{formatArs(p.amountArs)}</TableCell>
                  <TableCell align="right">{formatArs(p.exchangeRate)}</TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" label={PAYMENT_STATUS[p.status]?.label} color={PAYMENT_STATUS[p.status]?.color} />
                  </TableCell>
                  <TableCell>
                    {inv?.status === 'issued' ? (
                      <Typography variant="body2" sx={{ fontFamily: 'ui-monospace, monospace' }}>
                        {voucherLabel(inv)}
                      </Typography>
                    ) : inv?.status === 'failed' ? (
                      <Tooltip title={inv.error || ''}>
                        <Chip size="small" color="error" label="Error al facturar" />
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.disabled">
                        —
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {p.status === 'pending' && p.method === 'transfer' && (
                      <Tooltip title="Llegó la transferencia: confirmar el pago">
                        <IconButton size="small" color="success" disabled={busy} onClick={() => approvePayment(p)}>
                          <CheckCircleOutlined fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {inv?.status === 'issued' && (
                      <Tooltip title="Descargar factura">
                        <IconButton size="small" onClick={() => downloadInvoice(inv.id, notify)}>
                          <PictureAsPdfOutlined fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {canInvoice && (
                      <Tooltip title={inv ? 'Reintentar factura' : 'Emitir factura'}>
                        <IconButton
                          size="small"
                          disabled={busy}
                          onClick={() =>
                            act(() => api.post(`/platform/payments/${p.id}/invoice`), (d) => (d.status === 'issued' ? 'Factura emitida.' : `ARCA: ${d.error}`))
                          }
                        >
                          <ReplayOutlined fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!company.payments.length && <EmptyState title="Sin pagos todavía" />}
      </TableContainer>

      {dealing && (
        <DealDialog
          company={company}
          onClose={() => setDealing(false)}
          onSaved={() => {
            setDealing(false);
            reload();
          }}
        />
      )}
      {deleting && <DeleteCompanyDialog company={company} onClose={() => setDeleting(false)} onDeleted={() => navigate('/platform')} />}
      {unblocking && (
        <UnblockDialog
          company={company}
          onClose={() => setUnblocking(false)}
          onSaved={() => {
            setUnblocking(false);
            reload();
          }}
        />
      )}
      {editing && (
        <EditDialog
          company={company}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
    </>
  );
};

export default PlatformCompanyPage;
