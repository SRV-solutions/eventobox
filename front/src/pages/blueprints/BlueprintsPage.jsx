import { useState } from 'react';
import { Autocomplete, Button, MenuItem, Paper, Stack, TextField } from '@mui/material';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import { EmptyState, ErrorState, Loading, PageHeader } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useLoader } from '../../hooks/useLoader';
import { useUrlParams } from '../../hooks/useUrlParams';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DocumentCards, DocumentDialog } from './documents';

const eventLabel = (e) => `${e.eventName} — ${formatDate(e.dateEvent)}`;

/** Documentos compartidos: planos de cada salón y evento, remitos, listas… Se ven en el celular y se descargan. */
const BlueprintsPage = () => {
  const { can } = useAuth();
  const [uploading, setUploading] = useState(false);
  const [eventFilter, setEventFilter] = useState(null);
  const [kind, setKind] = useState('all'); // all | general | confidential
  const [search, setSearch] = useState('');
  const canUpload = can('blueprints', 'create');
  useUrlParams(({ accion, buscar }) => {
    if (accion === 'subir' && canUpload) setUploading(true);
    if (buscar) setSearch(buscar);
  });

  const { data, loading, error, reload } = useLoader(async () => {
    const [blueprints, events] = await Promise.all([api.get('/blueprints').then((r) => r.data), api.get('/events').then((r) => r.data)]);
    return { blueprints, events };
  }, []);

  const q = search.trim().toLowerCase();
  const visible = (data?.blueprints || []).filter(
    (b) =>
      (!eventFilter || b.eventId === eventFilter.id) &&
      (kind === 'all' || (kind === 'general' ? !b.eventId : b.confidential)) &&
      (!q || `${b.title} ${b.description ?? ''} ${b.Event?.eventName ?? ''} ${b.fileName}`.toLowerCase().includes(q)),
  );

  return (
    <>
      <PageHeader
        title="Documentos"
        subtitle="Planos y documentos de cada salón, evento y orden, a mano para el equipo."
        actions={
          canUpload && (
            <Button variant="contained" startIcon={<UploadFileOutlined />} onClick={() => setUploading(true)}>
              Subir documento
            </Button>
          )
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
        <TextField label="Buscar documento" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1 }} />
        <Autocomplete
          sx={{ flex: 1 }}
          options={data?.events || []}
          value={eventFilter}
          onChange={(_, v) => setEventFilter(v)}
          getOptionLabel={eventLabel}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          renderInput={(params) => <TextField {...params} label="Filtrar por evento" />}
        />
        <TextField select label="Mostrar" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="all">Todos</MenuItem>
          <MenuItem value="general">Generales (sin evento)</MenuItem>
          <MenuItem value="confidential">Confidenciales</MenuItem>
        </TextField>
      </Stack>

      {loading && !data ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !visible.length ? (
        <Paper variant="outlined">
          <EmptyState
            icon={DescriptionOutlined}
            title={data.blueprints.length ? 'No hay documentos con esos filtros' : 'Todavía no hay documentos'}
            description={canUpload && !data.blueprints.length ? 'Subí el primero: PDF, imagen o DWG de AutoCAD, hasta 25 MB.' : undefined}
          />
        </Paper>
      ) : (
        <DocumentCards docs={visible} events={data.events} onChanged={reload} />
      )}

      {uploading && (
        <DocumentDialog
          open
          events={data?.events}
          onClose={() => setUploading(false)}
          onSaved={() => {
            setUploading(false);
            reload();
          }}
        />
      )}
    </>
  );
};

export default BlueprintsPage;
