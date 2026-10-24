import { useRef, useState } from 'react';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  Grid,
  IconButton,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import DownloadOutlined from '@mui/icons-material/DownloadOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import EditOutlined from '@mui/icons-material/EditOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import FileViewer from '../../components/FileViewer';
import FormDialog from '../../components/FormDialog';
import { EmptyState, ErrorState, Loading } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useFeedback } from '../../context/FeedbackContext';
import { useLoader } from '../../hooks/useLoader';
import { api, errorMessage } from '../../lib/api';
import { getPrivateFile, saveFile } from '../../lib/privateFiles';
import { formatDate, formatDateTime, userName } from '../../lib/format';

/**
 * Documentos (antes "planos"): generales, de un evento o de una orden puntual, y opcionalmente confidenciales.
 * La pantalla Documentos, la ficha de la orden y la de cada evento usan estas mismas piezas.
 */

const MAX_BYTES = 25 * 1024 * 1024;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.dwg';
const TYPE_LABEL = { 'application/pdf': 'PDF', 'image/vnd.dwg': 'DWG', 'image/png': 'PNG', 'image/jpeg': 'JPG', 'image/webp': 'WEBP' };
const sizeLabel = (bytes) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);
const eventLabel = (e) => `${e.eventName} — ${formatDate(e.dateEvent)}`;

const CONFIDENTIAL_HELP = 'Lo ven solo el administrador, vos y los roles con el permiso «Documentos confidenciales».';

/**
 * Subir (sin `doc`) o editar (con `doc`). `preset` deja elegidos el evento y la orden (desde la ficha de una orden o un evento).
 * Los eventos se piden acá si no vienen de la pantalla.
 */
export const DocumentDialog = ({ open, doc, events: givenEvents, preset = {}, onClose, onSaved }) => {
  const { notify } = useFeedback();
  const input = useRef(null);
  const isEdit = !!doc;
  const loaded = useLoader(() => (open && !givenEvents ? api.get('/events').then((r) => r.data) : Promise.resolve(null)), [open, !givenEvents]);
  const events = givenEvents || loaded.data || [];

  const initialEventId = doc ? doc.eventId : (preset.eventId ?? null);
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState(doc?.title ?? '');
  const [eventId, setEventId] = useState(initialEventId);
  const [orderId, setOrderId] = useState(doc ? doc.serviceOrderId : (preset.serviceOrderId ?? null));
  const [description, setDescription] = useState(doc?.description ?? '');
  const [confidential, setConfidential] = useState(!!doc?.confidential);
  const [saving, setSaving] = useState(false);

  const event = events.find((e) => e.id === eventId) || (doc?.Event && doc.Event.id === eventId ? doc.Event : null);
  const orders = event?.ServiceOrders || [];

  const pick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > MAX_BYTES) return notify('El archivo pesa más de 25 MB.', 'error');
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  };

  const save = async () => {
    setSaving(true);
    try {
      let data;
      if (isEdit) {
        ({ data } = await api.patch(`/blueprints/${doc.id}`, { title: title.trim(), description: description.trim(), eventId, serviceOrderId: orderId, confidential }));
      } else {
        const form = new FormData();
        form.append('file', file);
        form.append('title', title.trim());
        if (eventId) form.append('eventId', eventId);
        if (orderId) form.append('serviceOrderId', orderId);
        if (description.trim()) form.append('description', description.trim());
        form.append('confidential', confidential ? 'true' : 'false');
        ({ data } = await api.post('/blueprints', form));
      }
      notify(data.message);
      onSaved();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={isEdit ? 'Editar documento' : 'Subir documento'}
      onSubmit={save}
      saving={saving}
      disabled={(!isEdit && !file) || !title.trim()}
      submitLabel={isEdit ? 'Guardar' : 'Subir'}
    >
      {!isEdit && (
        <>
          <Button variant="outlined" startIcon={<UploadFileOutlined />} onClick={() => input.current?.click()} sx={{ alignSelf: 'flex-start' }}>
            {file ? `${file.name} · ${sizeLabel(file.size)}` : 'Elegir archivo (PDF, imagen o DWG)'}
          </Button>
          <input ref={input} type="file" accept={ACCEPT} hidden onChange={pick} />
        </>
      )}
      <TextField label="Título" value={title} onChange={(e) => setTitle(e.target.value)} inputProps={{ maxLength: 160 }} required />
      <Autocomplete
        options={events}
        loading={!givenEvents && loaded.loading}
        value={event}
        onChange={(_, v) => {
          setEventId(v?.id ?? null);
          setOrderId(null);
        }}
        getOptionLabel={eventLabel}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        renderInput={(params) => <TextField {...params} label="Evento (opcional)" helperText="Sin evento, queda como documento general (por ejemplo, el plano del depósito)." />}
      />
      {event && orders.length > 0 && (
        <TextField
          select
          label="¿De qué orden?"
          value={orderId ?? ''}
          onChange={(e) => setOrderId(e.target.value === '' ? null : Number(e.target.value))}
          SelectProps={{ native: true }}
          InputLabelProps={{ shrink: true }}
          helperText="Si es de una sola orden (un remito, una lista de un proveedor), elegila. Si no, queda para todo el evento."
        >
          <option value="">Todo el evento</option>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              Orden #{o.id}
            </option>
          ))}
        </TextField>
      )}
      <TextField label="Notas (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} />
      <Box>
        <FormControlLabel control={<Switch checked={confidential} onChange={(e) => setConfidential(e.target.checked)} />} label="Confidencial" />
        <Typography variant="caption" color="text.secondary" component="div">
          {CONFIDENTIAL_HELP}
        </Typography>
      </Box>
    </FormDialog>
  );
};

/** Tarjetas con ver, descargar, editar y borrar (según los permisos de cada uno). */
export const DocumentCards = ({ docs, events, onChanged, columns = { xs: 12, sm: 6, lg: 4 }, showEvent = true }) => {
  const { can } = useAuth();
  const { notify, confirm } = useFeedback();
  const [viewing, setViewing] = useState(null); // archivo abierto en el visor
  const [downloads, setDownloads] = useState({}); // id -> avance (0 a 1, o null) de cada descarga
  const [editing, setEditing] = useState(null);
  const canEdit = can('blueprints', 'update');
  const canDelete = can('blueprints', 'delete');

  const fileOf = (b) => ({ path: `/blueprints/${b.id}/file?view=1`, title: b.title, fileName: b.fileName, mimeType: b.mimeType });

  /** Descargar: el avance se ve en el botón de esa tarjeta; las demás siguen funcionando. */
  const download = async (b) => {
    if (b.id in downloads) return;
    setDownloads((d) => ({ ...d, [b.id]: null }));
    try {
      const entry = await getPrivateFile(fileOf(b).path, { onProgress: (p) => setDownloads((d) => ({ ...d, [b.id]: p })) });
      saveFile(entry.url, b.fileName);
    } catch (err) {
      notify(errorMessage(err, 'No se pudo descargar el documento.'), 'error');
    } finally {
      setDownloads((d) => {
        const rest = { ...d };
        delete rest[b.id];
        return rest;
      });
    }
  };

  const remove = async (b) => {
    if (!(await confirm({ title: `Eliminar “${b.title}”`, message: 'El archivo se borra para todo el equipo.', confirmLabel: 'Eliminar', danger: true }))) return;
    try {
      const { data } = await api.delete(`/blueprints/${b.id}`);
      notify(data.message);
      onChanged();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <>
      <Grid container spacing={1.5}>
        {docs.map((b) => (
          <Grid item {...columns} key={b.id}>
            <Paper variant="outlined" sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Stack direction="row" spacing={1.5} alignItems="flex-start">
                <Box sx={{ width: 44, height: 44, borderRadius: 2, bgcolor: 'primary.main', color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0, fontWeight: 900, fontSize: 11 }}>
                  {TYPE_LABEL[b.mimeType] ?? 'ARCH'}
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontWeight: 800 }} noWrap title={b.title}>
                    {b.title}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" component="div" noWrap>
                    {sizeLabel(b.size)} · {formatDateTime(b.createdAt)} · {userName(b.Uploader) || '—'}
                  </Typography>
                </Box>
              </Stack>
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                {b.confidential && (
                  <Tooltip title={CONFIDENTIAL_HELP.replace('vos', 'quien lo subió')}>
                    <Chip size="small" color="warning" icon={<LockOutlined />} label="Confidencial" />
                  </Tooltip>
                )}
                {showEvent && (b.Event ? <Chip size="small" variant="outlined" label={eventLabel(b.Event)} sx={{ maxWidth: '100%' }} /> : <Chip size="small" label="General" />)}
                {b.serviceOrderId && <Chip size="small" variant="outlined" label={`Orden #${b.serviceOrderId}`} />}
              </Stack>
              {b.description && (
                <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
                  {b.description}
                </Typography>
              )}
              <Stack direction="row" spacing={1} sx={{ mt: 'auto', pt: 0.5 }} alignItems="center">
                {b.mimeType !== 'image/vnd.dwg' && (
                  <Button size="small" variant="contained" startIcon={<VisibilityOutlined />} onClick={() => setViewing(fileOf(b))}>
                    Ver
                  </Button>
                )}
                <Button
                  size="small"
                  startIcon={b.id in downloads ? <CircularProgress size={14} thickness={6} /> : <DownloadOutlined />}
                  onClick={() => download(b)}
                  disabled={b.id in downloads}
                >
                  {b.id in downloads ? `Bajando${downloads[b.id] != null ? ` ${Math.round(downloads[b.id] * 100)}%` : '…'}` : 'Descargar'}
                </Button>
                <Box sx={{ ml: 'auto' }} />
                {canEdit && (
                  <Tooltip title="Editar">
                    <IconButton size="small" onClick={() => setEditing(b)}>
                      <EditOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
                {canDelete && (
                  <Tooltip title="Eliminar">
                    <IconButton size="small" onClick={() => remove(b)} sx={{ '&:hover': { color: 'error.main' } }}>
                      <DeleteOutline fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
              </Stack>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <FileViewer file={viewing} onClose={() => setViewing(null)} />
      {editing && (
        <DocumentDialog
          open
          doc={editing}
          events={events}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </>
  );
};

/**
 * Documentos de un evento (`eventId`) o de una orden (`orderId`: los del evento en general más los de esa orden),
 * con el botón para subir uno que ya queda ligado.
 */
export const DocumentsPanel = ({ eventId, orderId, columns, emptyHint }) => {
  const { can } = useAuth();
  const [uploading, setUploading] = useState(false);
  const params = orderId ? { order: orderId } : { event: eventId };
  const { data, loading, error, reload } = useLoader(() => api.get('/blueprints', { params }).then((r) => r.data), [eventId, orderId]);
  const canUpload = can('blueprints', 'create');

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Typography variant="h5">Documentos</Typography>
        {canUpload && (
          <Button size="small" startIcon={<UploadFileOutlined />} onClick={() => setUploading(true)}>
            Subir documento
          </Button>
        )}
      </Stack>
      {loading && !data ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data.length ? (
        <Paper variant="outlined">
          <EmptyState icon={DescriptionOutlined} title="Sin documentos" description={emptyHint} />
        </Paper>
      ) : (
        <DocumentCards docs={data} onChanged={reload} columns={columns} showEvent={false} />
      )}
      {uploading && (
        <DocumentDialog
          open
          preset={{ eventId, serviceOrderId: orderId }}
          onClose={() => setUploading(false)}
          onSaved={() => {
            setUploading(false);
            reload();
          }}
        />
      )}
    </Box>
  );
};
