import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, TextField, Typography } from '@mui/material';
import DeleteForeverOutlined from '@mui/icons-material/DeleteForeverOutlined';
import { useFeedback } from '../../context/FeedbackContext';
import { api, errorMessage } from '../../lib/api';

const LABELS = [
  ['users', 'Usuarios'],
  ['items', 'Ítems'],
  ['categories', 'Categorías'],
  ['orders', 'Órdenes'],
  ['events', 'Eventos'],
  ['locations', 'Lugares'],
  ['documents', 'Documentos'],
  ['payslips', 'Recibos'],
  ['checkins', 'Fichajes'],
  ['payments', 'Cobros'],
];

/**
 * Borrar una empresa con todo lo suyo. Muestra qué se borra, si se puede (con facturas o pagos no:
 * se suspende) y pide escribir el nombre exacto para confirmar.
 */
const DeleteCompanyDialog = ({ company, onClose, onDeleted }) => {
  const { notify } = useFeedback();
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api
      .get(`/platform/companies/${company.id}/deletion`)
      .then((r) => setPreview(r.data))
      .catch((err) => setError(errorMessage(err)));
  }, [company.id]);

  const matches = typed.trim() === company.name.trim();

  const remove = async () => {
    setDeleting(true);
    try {
      const { data } = await api.delete(`/platform/companies/${company.id}`, { data: { confirmName: typed } });
      notify(data.message);
      onDeleted();
    } catch (err) {
      notify(errorMessage(err), 'error');
      setDeleting(false);
    }
  };

  return (
    <Dialog open onClose={deleting ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ textTransform: 'none' }}>Borrar {company.name}</DialogTitle>
      <DialogContent>
        {!preview && !error && (
          <Box sx={{ py: 4, textAlign: 'center' }}>
            <CircularProgress size={28} />
          </Box>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        {preview && (
          <Stack spacing={2}>
            {preview.canDelete ? (
              <Alert severity="error">
                Se borra la empresa con <b>todos</b> sus datos y archivos. <b>No se puede deshacer.</b> No se manda ningún mail. La auditoría se conserva.
              </Alert>
            ) : (
              <Alert severity="warning">
                <b>No se puede borrar.</b>
                {preview.blockers.map((b) => (
                  <Typography key={b} variant="body2" sx={{ mt: 0.5 }}>
                    {b}
                  </Typography>
                ))}
              </Alert>
            )}
            <Grid container spacing={1}>
              {LABELS.map(([key, label]) => (
                <Grid item xs={4} sm={3} key={key}>
                  <Typography variant="caption" color="text.secondary">
                    {label}
                  </Typography>
                  <Typography sx={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{Number(preview.counts[key] || 0).toLocaleString('es-AR')}</Typography>
                </Grid>
              ))}
            </Grid>
            {preview.canDelete && (
              <TextField
                label={`Escribí "${company.name}" para confirmar`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoFocus
                fullWidth
                disabled={deleting}
                error={!!typed && !matches}
                helperText={typed && !matches ? 'Tiene que ser el nombre exacto.' : ' '}
              />
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} color="inherit" disabled={deleting}>
          {preview?.canDelete ? 'Cancelar' : 'Cerrar'}
        </Button>
        {preview?.canDelete && (
          <Button variant="contained" color="error" startIcon={<DeleteForeverOutlined />} onClick={remove} disabled={!matches || deleting}>
            {deleting ? 'Borrando…' : 'Borrar para siempre'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
};

export default DeleteCompanyDialog;
