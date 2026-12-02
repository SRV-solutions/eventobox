import { useEffect, useState } from 'react';
import { Box, Button, Chip, Divider, Grid, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material';
import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import PictureAsPdfOutlined from '@mui/icons-material/PictureAsPdfOutlined';
import ReceiptLongOutlined from '@mui/icons-material/ReceiptLongOutlined';
import UploadOutlined from '@mui/icons-material/UploadOutlined';
import { CompanyLogo } from '../../components/Brand';
import ImagePicker from '../../components/ImagePicker';
import { ErrorState, Loading, PageHeader } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useFeedback } from '../../context/FeedbackContext';
import { useLoader } from '../../hooks/useLoader';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { downloadInvoice, voucherLabel } from '../../lib/invoices';
import { formatArs, formatUsd, periodLabel } from '../../lib/money';
import { BRAND } from '../../theme';
import CompanyForm from './CompanyForm';
import PlansSection from './PlansSection';
import { EMPTY_COMPANY } from './companyDefaults';

/** Logo de la empresa: aparece arriba a la izquierda para todo el equipo y en los PDF de órdenes. */
const LogoEditor = ({ company, onChanged }) => {
  const { notify, confirm } = useFeedback();
  const { refresh } = useAuth();
  const [busy, setBusy] = useState(false);

  const run = async (request, message) => {
    setBusy(true);
    try {
      await request();
      notify(message);
      await refresh(); // La barra lateral muestra el logo nuevo al instante.
      onChanged();
    } catch (err) {
      notify(errorMessage(err, 'No se pudo actualizar el logo.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const upload = (file) => {
    const form = new FormData();
    form.append('file', file);
    run(() => api.post('/company/logo', form), 'Logo actualizado.');
  };

  const remove = async () => {
    if (await confirm({ title: 'Quitar el logo', confirmLabel: 'Quitar' })) run(() => api.delete('/company/logo'), 'Logo quitado.');
  };

  return (
    <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3, p: 2, borderRadius: 2, bgcolor: 'surface2' }}>
      <Box sx={{ opacity: busy ? 0.5 : 1 }}>
        <CompanyLogo company={company} size={64} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 800 }}>Logo</Typography>
        <Typography variant="body2" color="text.secondary">
          PNG o JPG cuadrado, hasta 5 MB. Se ve arriba a la izquierda y en los PDF.
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <ImagePicker size="small" variant="outlined" startIcon={<UploadOutlined />} onPick={upload} onError={(m) => notify(m, 'error')} disabled={busy}>
            {company.logoUrl ? 'Cambiar logo' : 'Subir logo'}
          </ImagePicker>
          {company.logoUrl && (
            <Button size="small" color="inherit" onClick={remove} disabled={busy}>
              Quitar
            </Button>
          )}
        </Stack>
      </Box>
    </Stack>
  );
};

/** Un dato para transferir, con botón para copiarlo. */
const CopyRow = ({ label, value, big }) => {
  const { notify } = useFeedback();
  if (!value) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      notify(`${label} copiado.`);
    } catch {
      notify('No se pudo copiar: seleccioná el texto a mano.', 'warning');
    }
  };
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ minWidth: 0 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.disabled" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          {label}
        </Typography>
        <Typography sx={{ fontWeight: big ? 900 : 600, fontSize: big ? 20 : 14, wordBreak: 'break-all', userSelect: 'all' }}>{value}</Typography>
      </Box>
      <Tooltip title={`Copiar ${label.toLowerCase()}`}>
        <IconButton size="small" onClick={copy}>
          <ContentCopyOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
};

/** Adónde transferir el abono: la cuenta que SRV carga en su panel. */
const TransferBox = ({ transfer }) => (
  <Box sx={{ mt: 2, p: 2, borderRadius: 2, border: 1, borderColor: 'divider' }}>
    <Typography variant="subtitle2" sx={{ mb: 1 }}>
      Transferí a
    </Typography>
    <Stack spacing={1}>
      <CopyRow label="Alias" value={transfer.alias} big />
      {transfer.holder && (
        <Typography variant="body2" color="text.secondary">
          Titular: <b>{transfer.holder}</b>
          {transfer.cuit ? ` · CUIT ${transfer.cuit}` : ''}
          {transfer.bank ? ` · ${transfer.bank}` : ''}
        </Typography>
      )}
      <CopyRow label="CBU / CVU" value={transfer.cbu} />
    </Stack>
  </Box>
);

/** La factura de ARCA del mes, lista para descargar. */
const InvoiceRow = ({ invoice }) => {
  const { notify } = useFeedback();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    await downloadInvoice(invoice.id, notify);
    setBusy(false);
  };
  return (
    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 2, p: 1.5, borderRadius: 2, bgcolor: 'surface2' }}>
      <ReceiptLongOutlined color="action" />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          Factura {voucherLabel(invoice)}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Emitida el {formatDate(invoice.issuedAt)} · CAE {invoice.cae}
        </Typography>
      </Box>
      <Button size="small" variant="outlined" startIcon={<PictureAsPdfOutlined />} onClick={download} disabled={busy}>
        PDF
      </Button>
    </Stack>
  );
};

/**
 * El abono del mes: se paga a principio de mes y habilita el uso de Event Box durante ese mes.
 * El día de cobro (5) se fija el monto en pesos, se emite la factura y se paga por transferencia al alias de SRV.
 */
const MonthCard = ({ data, plan }) => {
  const { month, transfer } = data;
  const invoice = data.charge?.Invoice?.status === 'issued' ? data.charge.Invoice : null;
  return (
    <Paper variant="outlined" sx={{ p: 3, height: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
        <Box>
          <Typography variant="overline" color="text.disabled">
            Abono de {periodLabel(month.period)}
          </Typography>
          <Typography variant="h5">Plan {plan?.name}</Typography>
        </Box>
        <Chip label={month.paid ? 'Pagado' : 'Pendiente'} color={month.paid ? 'success' : 'warning'} />
      </Stack>

      {month.paid ? (
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 3, p: 2, borderRadius: 2, bgcolor: 'surface2' }}>
          <CheckCircleOutlined color="success" />
          <Typography>El mes está pago: pueden usar Event Box sin restricciones.</Typography>
        </Stack>
      ) : (
        <Box sx={{ mt: 3, p: 2, borderRadius: 2, bgcolor: 'surface2' }}>
          <Typography variant="body2" color="text.secondary">
            {month.fixed ? 'Monto a transferir' : 'Lo que deben'} de {periodLabel(month.period)}
          </Typography>
          <Typography sx={{ fontSize: 32, fontWeight: 900, letterSpacing: '-0.03em', color: BRAND.orange }}>
            {month.amountArs ? formatArs(month.amountArs) : formatUsd(month.amountUsd)}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="div">
            {formatUsd(month.amountUsd)}
            {month.rate
              ? month.fixed
                ? ` × dólar blue ${formatArs(month.rate.sell)} del ${formatDate(month.rate.updatedAt)}`
                : ` × dólar blue ${formatArs(month.rate.sell)} de hoy · el monto se fija el día ${month.chargeDay}, con la factura`
              : ''}
          </Typography>
          <Typography variant="body2" sx={{ mt: 1.5, fontWeight: 700 }}>
            Vence el {formatDate(month.dueDate)}.
          </Typography>
        </Box>
      )}

      {invoice && <InvoiceRow invoice={invoice} />}
      {!month.paid && transfer && <TransferBox transfer={transfer} />}

      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {month.paid
          ? 'Gracias. La factura de cada mes queda abajo, en Facturas.'
          : transfer
            ? 'Transferí el monto exacto. Apenas SRV confirma la transferencia, el mes queda pago.'
            : 'Para pagar, coordiná con SRV. Apenas se registra el pago, el mes queda habilitado.'}
      </Typography>
    </Paper>
  );
};

/** Facturas de ARCA de los últimos meses. */
const InvoicesList = ({ invoices }) => {
  const { notify } = useFeedback();
  if (!invoices?.length) return null;
  return (
    <Paper variant="outlined" sx={{ p: 3, mt: 2 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>
        Facturas
      </Typography>
      <Stack divider={<Divider flexItem />}>
        {invoices.map((inv) => (
          <Stack key={inv.id} direction="row" alignItems="center" spacing={2} sx={{ py: 1 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 700, textTransform: 'capitalize' }}>
                {inv.serviceFrom ? periodLabel(inv.serviceFrom.slice(0, 7)) : '—'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {voucherLabel(inv)} · {formatDate(inv.issuedAt)}
              </Typography>
            </Box>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {formatArs(inv.amountArs)}
            </Typography>
            <Tooltip title="Descargar PDF">
              <IconButton size="small" onClick={() => downloadInvoice(inv.id, notify)}>
                <PictureAsPdfOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
};

const BillingPage = () => {
  const { notify } = useFeedback();
  const { refresh, plan } = useAuth();
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const { data, loading, error, reload } = useLoader(() => api.get('/billing').then((r) => r.data), []);

  useEffect(() => {
    if (data && !form) setForm({ ...EMPTY_COMPANY, ...Object.fromEntries(Object.entries(data.company).map(([k, v]) => [k, v ?? ''])) });
  }, [data, form]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      // El logo se maneja aparte (LogoEditor): no se manda acá para no pisar uno recién subido.
      // eslint-disable-next-line no-unused-vars
      const { logoUrl, ...companyData } = form;
      await api.patch('/company', companyData);
      notify('Datos de la empresa guardados.');
      await refresh();
      reload();
    } catch (err) {
      setErrors(fieldErrors(err));
      notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Mi empresa" subtitle="Datos de la empresa, abono del mes y plan." />

      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <MonthCard data={data} plan={plan} />
        </Grid>
        <Grid item xs={12} md={7}>
          <Paper variant="outlined" component="form" onSubmit={save} noValidate sx={{ p: 3 }}>
            <Typography variant="h6" sx={{ mb: 2 }}>
              Datos de la empresa
            </Typography>
            <LogoEditor company={data.company} onChanged={reload} />
            {form && <CompanyForm value={form} onChange={setForm} errors={errors} />}
            <Stack direction="row" justifyContent="flex-end" sx={{ mt: 2 }}>
              <Button type="submit" variant="contained" disabled={saving || !form?.name?.trim()}>
                {saving ? 'Guardando…' : 'Guardar'}
              </Button>
            </Stack>
          </Paper>
        </Grid>
      </Grid>

      <InvoicesList invoices={data.invoices} />

      <PlansSection onChanged={reload} />
    </>
  );
};

export default BillingPage;
