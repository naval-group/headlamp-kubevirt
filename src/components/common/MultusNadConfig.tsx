import { Icon } from '@iconify/react';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useSnackbar } from 'notistack';
import React, { useEffect, useState } from 'react';
import {
  CLUSTER_CONFIG_NAME,
  parseNamespaceList,
  saveClusterConfig,
  useClusterConfig,
} from '../../utils/clusterConfig';
import {
  MULTUS_GLOBAL_NAMESPACES_KEY,
  MULTUS_NAMESPACE_ISOLATION_KEY,
  parseMultusConfig,
} from '../../utils/nadSelection';

/**
 * Cluster-wide setting: mirror of the Multus `namespaceIsolation` and `globalNamespaces`
 * settings, so the VM form lists the NADs a VM can actually use. Display only: Multus enforces
 * them. Stored in the cluster's headlamp-kubevirt-config ConfigMap so all users get the same value.
 */
export default function MultusNadConfig() {
  const { enqueueSnackbar } = useSnackbar();
  const config = useClusterConfig();
  const current = parseMultusConfig(config.data);
  const currentGlobal = current.globalNamespaces.join(',');
  const [isolation, setIsolation] = useState(current.namespaceIsolation);
  const [globalValue, setGlobalValue] = useState(currentGlobal);
  const [saving, setSaving] = useState(false);

  useEffect(() => setIsolation(current.namespaceIsolation), [current.namespaceIsolation]);
  useEffect(() => setGlobalValue(currentGlobal), [currentGlobal]);

  const parsed = parseNamespaceList(globalValue);
  const normalized = parsed.join(',');
  const dirty = isolation !== current.namespaceIsolation || normalized !== currentGlobal;
  const configured =
    config.data[MULTUS_NAMESPACE_ISOLATION_KEY] !== undefined ||
    config.data[MULTUS_GLOBAL_NAMESPACES_KEY] !== undefined;

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveClusterConfig(config.namespace, {
        [MULTUS_NAMESPACE_ISOLATION_KEY]: isolation ? 'true' : 'false',
        [MULTUS_GLOBAL_NAMESPACES_KEY]: normalized,
      });
      enqueueSnackbar('Multus settings saved for this cluster', { variant: 'success' });
      config.reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      enqueueSnackbar(
        `Could not save ${config.namespace}/${CLUSTER_CONFIG_NAME}: ${msg}. ` +
          'Editing this setting requires permission to update that ConfigMap.',
        { variant: 'error' }
      );
    } finally {
      setSaving(false);
    }
  };

  const willList = isolation
    ? `<VM namespace>${parsed.length ? `, ${parsed.join(', ')}` : ''}`
    : 'All namespaces';

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box display="flex" alignItems="center" gap={1}>
        <Icon icon="mdi:lan" width={20} style={{ color: '#2196f3' }} />
        <Typography variant="subtitle1" fontWeight={500} flex={1}>
          Multus Network Namespaces
        </Typography>
        <Chip
          label={configured ? 'Cluster ConfigMap' : 'Not set (all namespaces)'}
          size="small"
          color={configured ? 'success' : 'warning'}
          variant="outlined"
        />
      </Box>

      <Typography variant="body2" color="text.secondary">
        Set these to match the Multus configuration, so the VM network dropdown lists the
        NetworkAttachmentDefinitions a VM can use. They only change what the form lists: Multus
        enforces them. Applies to all users of this cluster (stored in ConfigMap{' '}
        <code>
          {config.namespace}/{CLUSTER_CONFIG_NAME}
        </code>
        , keys <code>{MULTUS_NAMESPACE_ISOLATION_KEY}</code> and{' '}
        <code>{MULTUS_GLOBAL_NAMESPACES_KEY}</code>).
      </Typography>

      {config.error && (
        <Alert severity="warning">
          Could not read the cluster configuration ({config.error}). The VM form will list NADs from
          all namespaces it can read.
        </Alert>
      )}

      <FormControlLabel
        control={
          <Switch
            checked={isolation}
            onChange={e => setIsolation(e.target.checked)}
            disabled={!config.loaded || saving}
          />
        }
        label="Namespace isolation (namespaceIsolation)"
      />

      <Box display="flex" gap={1} alignItems="flex-start">
        <TextField
          size="small"
          fullWidth
          label="Global namespaces (globalNamespaces, comma-separated)"
          placeholder="e.g. default,networks"
          value={globalValue}
          onChange={e => setGlobalValue(e.target.value)}
          helperText={`VM network dropdown lists: ${willList}`}
          disabled={!config.loaded || saving}
        />
        <Button
          variant="contained"
          size="small"
          onClick={handleSave}
          disabled={!config.loaded || !!config.error || saving || !dirty}
          sx={{ mt: 0.5 }}
        >
          Save
        </Button>
      </Box>
    </Box>
  );
}
