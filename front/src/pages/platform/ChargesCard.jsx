import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AccountBalanceOutlined from '@mui/icons-material/AccountBalanceOutlined';
import PlayArrowOutlined from '@mui/icons-material/PlayArrowOutlined';
import ReceiptLongOutlined from '@mui/icons-material/ReceiptLongOutlined';
import FormDialog from '../../components/FormDialog';
import { useAuth } from '../../context/AuthContext';
import { useFeedback } from '../../context/FeedbackContext';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { formatArs, mailNoteFor, periodLabel } from '../../lib/money';

/** Cuenta a la que las empresas transfieren el abono, y si el cobro del mes se arma y factura solo. */
const SettingsDialog = ({ settings, onClose, onSaved }) => {
  const { notify } = useFeedback();
  const { user } = useAuth();
  const t = settings.transfer || {};
  const [form, setForm] = useState({
    alias: t.alias || '',
    holder: t.holder || '',
    cuit: t.cuit || '',
    bank: t.bank || '',
    cbu: t.cbu || '',
    autoCharges: settings.autoCharges,
    autoInvoice: settings.autoInvoice,
    notifyCompanies: !!settings.notifyCompanies,
    // La primera vez se propone el mail de quien configura (SRV): los avisos le llegan a él.
    notifyCopyTo: settings.notifyCopyTo ?? (settings.transfer ? '' : user?.email || ''),
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const { alias, holder, cuit, bank, cbu, autoCharges, autoInvoice, notifyCompanies, notifyCopyTo } = form;
      await api.put('/platform/billing-settings', { transfer: { alias, holder, cuit, bank, cbu }, autoCharges, autoInvoice, notifyCompanies, notifyCopyTo });
      notify('Datos de cobro guardados.');
      onSaved();
    } catch (err) {
      setErrors(fieldErrors(err));
      notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog open onClose={onClose} title="Cobros del mes" onSubmit={save} saving={saving} maxWidth="sm">
      <Typography variant="body2" color="text.secondary">
        Las empresas ven estos datos en Mi empresa y en el mail del abono para transferirte. Sin alias no se arma ningún cobro.
      </Typography>
      <TextField label="Alias" value={form.alias} onChange={set('alias')} required error={!!errors.alias} helperText={errors.alias || 'El alias de tu cuenta (CBU o CVU).'} autoFocus />
      <Grid container spacing={2}>
        <Grid item xs={12} sm={7}>
          <TextField fullWidth label="Titular" value={form.holder} onChange={set('holder')} helperText="Así confirman que la cuenta es la tuya." />
        </Grid>
        <Grid item xs={12} sm={5}>
          <TextField fullWidth label="CUIT del titular" value={form.cuit} onChange={set('cuit')} error={!!errors.cuit} helperText={errors.cuit} inputProps={{ inputMode: 'numeric' }} />
        </Grid>
        <Grid item xs={12} sm={5}>
          <TextField fullWidth label="Banco o billetera" value={form.bank} onChange={set('bank')} />
        </Grid>
        <Grid item xs={12} sm={7}>
          <TextField fullWidth label="CBU / CVU (opcional)" value={form.cbu} onChange={set('cbu')} error={!!errors.cbu} helperText={errors.cbu || '22 dígitos.'} inputProps={{ inputMode: 'numeric' }} />
        </Grid>
      </Grid>
      <FormControlLabel
        control={<Switch checked={form.autoCharges} onChange={(e) => setForm((f) => ({ ...f, autoCharges: e.target.checked }))} />}
        label="Armar los cobros solos el día de cobro"
      />
      <FormControlLabel
        control={<Switch checked={form.autoInvoice} onChange={(e) => setForm((f) => ({ ...f, autoInvoice: e.target.checked }))} />}
        label="Emitir la factura en ARCA al armar el cobro"
      />
      <Typography variant="subtitle2" sx={{ pt: 1 }}>
        Mails
      </Typography>
      <FormControlLabel
        control={<Switch color="warning" checked={form.notifyCompanies} onChange={(e) => setForm((f) => ({ ...f, notifyCompanies: e.target.checked }))} />}
        label="Avisar por mail a las empresas"
      />
      <Alert severity={form.notifyCompanies ? 'warning' : 'info'} sx={{ mt: -1 }}>
        {form.notifyCompanies
          ? 'A cada empresa le llegan el mail del cobro (monto, alias y factura) y el de pago recibido.'
          : 'Apagado: a ninguna empresa le llega ningún mail de cobros ni de pagos. Lo ven igual en Mi empresa.'}
      </Alert>
      <TextField
        type="email"
        label="Mandarme cada aviso a"
        value={form.notifyCopyTo}
        onChange={set('notifyCopyTo')}
        error={!!errors.notifyCopyTo}
        helperText={errors.notifyCopyTo || 'Tu mail: te llega cada aviso que se arma (con el interruptor apagado, solo a vos). Vacío: no te llega nada.'}
      />
    </FormDialog>
  );
};

const STEP_LABEL = { config: 'Configuración', certificado: 'Certificado', wsaa: 'Inicio de sesión en ARCA (WSAA)', wsfe: 'Facturación (WSFE)' };

/** Prueba ARCA de punta a punta sin emitir nada y muestra el motivo exacto si falla. */
const ArcaTestDialog = ({ open, onClose }) => {
  const [result, setResult] = useState(null);
  const [testing, setTesting] = useState(false);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const { data } = await api.post('/platform/arca-test');
      setResult(data);
    } catch (err) {
      setResult({ ok: false, error: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };
  const close = () => {
    setResult(null);
    onClose();
  };

  return (
    <Dialog open={open} onClose={testing ? undefined : close} maxWidth="sm" fullWidth>
      <DialogTitle>Probar ARCA</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Lee el certificado, inicia sesión en ARCA y consulta el último comprobante del punto de venta. No emite nada.
          </Typography>
          {result &&
            (result.ok ? (
              <Alert severity="success">
                ARCA responde bien en <b>{result.production ? 'producción' : 'homologación (pruebas)'}</b>.
                <Box component="ul" sx={{ m: 0, mt: 1, pl: 2 }}>
                  <li>CUIT {result.cuit} · punto de venta {result.pointOfSale} · Factura {result.voucherType === 11 ? 'C' : result.voucherType}</li>
                  <li>Último comprobante emitido: {result.lastVoucher}. La próxima factura va a ser la {result.lastVoucher + 1}.</li>
                  {result.certificate && <li>El certificado vence el {formatDate(result.certificate.expiresAt)}.</li>}
                  {result.pointsOfSale?.length > 0 && (
                    <li>
                      Puntos de venta en ARCA: {result.pointsOfSale.map((p) => `${p.number} (${p.type}${p.blocked ? ', bloqueado' : ''})`).join(' · ')}
                    </li>
                  )}
                </Box>
              </Alert>
            ) : (
              <Alert severity="error">
                {result.step && <b>{STEP_LABEL[result.step]}: </b>}
                {result.error}
                {result.hint && (
                  <Typography variant="body2" sx={{ mt: 1 }}>
                    {result.hint}
                  </Typography>
                )}
                {result.certificate && (
                  <Typography variant="caption" component="div" sx={{ mt: 1 }}>
                    Certificado: {result.certificate.subject} · vence el {formatDate(result.certificate.expiresAt)}
                  </Typography>
                )}
              </Alert>
            ))}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={close} color="inherit" disabled={testing}>
          Cerrar
        </Button>
        <Button variant="contained" onClick={test} disabled={testing}>
          {testing ? 'Probando…' : 'Probar'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

/** Qué pasó con cada empresa al armar los cobros. */
const RunResultDialog = ({ run, onClose }) => (
  <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
    <DialogTitle sx={{ textTransform: 'none' }}>Cobros de {periodLabel(run.period)}</DialogTitle>
    <DialogContent>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Empresa</TableCell>
            <TableCell>Resultado</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {run.results.map((r) => (
            <TableRow key={r.companyId}>
              <TableCell>{r.company}</TableCell>
              <TableCell>
                {r.paymentId ? (
                  <Stack spacing={0.5} alignItems="flex-start">
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      Cobro armado: {formatArs(r.amountArs)}
                    </Typography>
                    {r.invoice === 'issued' && <Chip size="small" color="success" variant="outlined" label="Facturado" />}
                    {r.invoice === 'failed' && <Typography variant="caption" color="error">Factura con error: {r.invoiceError}</Typography>}
                    {r.invoice === 'none' && <Typography variant="caption" color="text.secondary">Sin factura (ARCA apagado o sin configurar)</Typography>}
                  </Stack>
                ) : r.error ? (
                  <Typography variant="body2" color="error">
                    {r.error}
                  </Typography>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    {r.skipped}
                  </Typography>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2 }}>
      <Button variant="contained" onClick={onClose}>
        Listo
      </Button>
    </DialogActions>
  </Dialog>
);

/**
 * Cobros del mes en el Panel SRV: adónde transfieren las empresas, cómo viene el mes y los botones
 * para armar los cobros a mano y probar ARCA.
 */
const ChargesCard = ({ overview, onChanged }) => {
  const { notify, confirm } = useFeedback();
  const [editing, setEditing] = useState(false);
  const [testingArca, setTestingArca] = useState(false);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState(null);
  const { charges, billingSettings: settings } = overview;
  const transfer = settings.transfer;
  const mailNote = mailNoteFor(settings);

  const runNow = async () => {
    const ok = await confirm({
      title: `Armar los cobros de ${periodLabel(charges.period)}`,
      message: `A cada empresa que debe el mes se le arma el cobro al dólar blue de ahora${settings.autoInvoice ? ' y se emite la factura en ARCA' : ''}. ${mailNote} Las que ya lo tienen, están al día, en prueba, bloqueadas o desbloqueadas a mano quedan como están.`,
      confirmLabel: 'Armar cobros',
    });
    if (!ok) return;
    setRunning(true);
    try {
      const { data } = await api.post('/platform/charges/run');
      setRun(data);
      onChanged();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setRunning(false);
    }
  };

  const schedule = !settings.autoCharges
    ? 'Automático apagado: se arman con el botón.'
    : charges.nextRun
      ? `Se arman solos el ${formatDate(charges.nextRun)} desde las 9.`
      : `Se arman solos desde el día ${charges.chargeDay}; las empresas que salen de la prueba, al terminarla.`;

  return (
    <Paper variant="outlined" sx={{ p: 2.5, mb: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="overline" color="text.disabled">
            Cobros de {periodLabel(charges.period)}
          </Typography>
          {transfer ? (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <AccountBalanceOutlined fontSize="small" color="action" />
              <Typography sx={{ fontWeight: 800 }}>{transfer.alias}</Typography>
              <Typography variant="body2" color="text.secondary">
                {[transfer.holder, transfer.bank].filter(Boolean).join(' · ')}
              </Typography>
            </Stack>
          ) : (
            <Alert severity="warning" sx={{ mt: 0.5 }}>
              Cargá el alias para transferencias: sin alias no se arman los cobros del día {charges.chargeDay}.
            </Alert>
          )}
          <Typography variant="body2" sx={{ mt: 1 }}>
            {charges.total
              ? `${charges.total} cobros armados · ${charges.paid} pagos · ${charges.pending} pendientes${charges.pending ? ` (${formatArs(charges.pendingArs)})` : ''} · ${charges.invoiced} facturados`
              : 'Todavía no se armó ningún cobro este mes.'}
            {charges.invoiceFailed > 0 && (
              <Typography component="span" variant="body2" color="error" sx={{ fontWeight: 700 }}>
                {` · ${charges.invoiceFailed} con error de factura`}
              </Typography>
            )}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="div">
            {schedule} {settings.autoInvoice ? 'Con factura de ARCA.' : 'Sin factura automática.'}
          </Typography>
          <Typography variant="caption" color={settings.notifyCompanies ? 'warning.main' : 'text.secondary'} component="div">
            {mailNote}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
          <Button variant="outlined" onClick={() => setEditing(true)}>
            {transfer ? 'Configurar' : 'Cargar alias'}
          </Button>
          <Button variant="outlined" startIcon={<ReceiptLongOutlined />} onClick={() => setTestingArca(true)}>
            Probar ARCA
          </Button>
          <Button variant="contained" startIcon={<PlayArrowOutlined />} onClick={runNow} disabled={!transfer || running}>
            {running ? 'Armando…' : 'Armar cobros ahora'}
          </Button>
        </Stack>
      </Stack>

      {editing && (
        <SettingsDialog
          settings={settings}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      )}
      <ArcaTestDialog open={testingArca} onClose={() => setTestingArca(false)} />
      {run && <RunResultDialog run={run} onClose={() => setRun(null)} />}
    </Paper>
  );
};

export default ChargesCard;
