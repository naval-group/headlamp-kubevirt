import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material';
import { useSnackbar } from 'notistack';
import React, { useEffect, useState } from 'react';

const UNITS: Record<string, number> = {
  '': 1,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  Ki: 2 ** 10,
  Mi: 2 ** 20,
  Gi: 2 ** 30,
  Ti: 2 ** 40,
  Pi: 2 ** 50,
};

/** Bytes of a storage quantity such as "30Gi" or "500M"; NaN if it is not one. */
export function storageBytes(q: string | undefined): number {
  const m = (q || '').trim().match(/^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|Pi|k|M|G|T|P)?$/);
  if (!m) return NaN;
  return parseFloat(m[1]) * UNITS[m[2] || ''];
}

const BINARY_UNITS = ['Pi', 'Ti', 'Gi', 'Mi', 'Ki'] as const;

/**
 * A storage quantity for people: CDI writes PVC sizes in bytes ("80530636800"), shown as
 * "75Gi". Whole units where possible, else up to 2 decimals; the input if it is not a size.
 */
export function formatStorage(q: string | undefined): string {
  const bytes = storageBytes(q);
  if (isNaN(bytes)) return q || '';
  for (const unit of BINARY_UNITS) {
    const value = bytes / UNITS[unit];
    if (value >= 1) return `${Number.isInteger(value) ? value : +value.toFixed(2)}${unit}`;
  }
  return `${bytes}`;
}

/** The whole number of Gi at or above a size, as a quantity ("75.3Gi" -> "76Gi"). */
function ceilGi(bytes: number): string {
  return `${Math.ceil(bytes / UNITS.Gi)}Gi`;
}

interface ExpandPvcDialogProps {
  open: boolean;
  namespace: string;
  pvcName: string;
  diskName: string;
  isOsDisk?: boolean;
  onClose: () => void;
  /** Called with the new requested size after the PVC was patched. */
  onExpanded?: (size: string) => void;
}

/**
 * Grows a VM disk by raising its PVC's requested size. This is the way to resize a disk whose
 * DataVolume already exists: KubeVirt only uses a DataVolumeTemplate to create the DataVolume.
 * The PVC is patched at once, separately from saving the VM.
 */
export default function ExpandPvcDialog({
  open,
  namespace,
  pvcName,
  diskName,
  isOsDisk,
  onClose,
  onExpanded,
}: ExpandPvcDialogProps) {
  const { enqueueSnackbar } = useSnackbar();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requested, setRequested] = useState<string>('');
  const [capacity, setCapacity] = useState<string>('');
  const [storageClass, setStorageClass] = useState<string>('');
  // true / false from the StorageClass; null when it could not be read
  const [canExpand, setCanExpand] = useState<boolean | null>(null);
  const [resizing, setResizing] = useState<string>('');
  const [loadError, setLoadError] = useState<string>('');
  const [newSize, setNewSize] = useState('');
  // The size error is shown once the user has typed: the field starts at the current size
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    setCanExpand(null);
    setResizing('');
    setTouched(false);
    (async () => {
      try {
        const pvc = await ApiProxy.request(
          `/api/v1/namespaces/${namespace}/persistentvolumeclaims/${pvcName}`
        );
        if (cancelled) return;
        const req = pvc?.spec?.resources?.requests?.storage || '';
        setRequested(req);
        setCapacity(pvc?.status?.capacity?.storage || '');
        // Start from the current size in whole Gi (CDI writes the request in bytes)
        const reqBytes = storageBytes(req);
        setNewSize(isNaN(reqBytes) ? req : ceilGi(reqBytes));
        const pending = (pvc?.status?.conditions || []).find(
          (c: { type?: string; status?: string }) =>
            ['Resizing', 'FileSystemResizePending'].includes(c.type || '') && c.status === 'True'
        );
        setResizing(pending?.type || '');
        const sc = pvc?.spec?.storageClassName || '';
        setStorageClass(sc);
        if (sc) {
          try {
            const scObj = await ApiProxy.request(`/apis/storage.k8s.io/v1/storageclasses/${sc}`);
            if (!cancelled) setCanExpand(scObj?.allowVolumeExpansion === true);
          } catch {
            // Users limited to their namespace often cannot read StorageClasses
            if (!cancelled) setCanExpand(null);
          }
        }
      } catch (e: unknown) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, namespace, pvcName]);

  const newBytes = storageBytes(newSize);
  const oldBytes = storageBytes(requested);
  const sizeError = !newSize
    ? 'Enter a size'
    : isNaN(newBytes)
    ? 'Use a size like 40Gi'
    : !isNaN(oldBytes) && newBytes <= oldBytes
    ? `Must be larger than ${formatStorage(requested)}: disks can only grow`
    : '';
  const showSizeError = touched && !!sizeError;

  const expand = async () => {
    setSaving(true);
    try {
      await ApiProxy.request(`/api/v1/namespaces/${namespace}/persistentvolumeclaims/${pvcName}`, {
        method: 'PATCH',
        body: JSON.stringify({ spec: { resources: { requests: { storage: newSize.trim() } } } }),
        headers: { 'Content-Type': 'application/merge-patch+json' },
      });
      enqueueSnackbar(`Disk ${diskName}: PVC ${pvcName} is growing to ${newSize.trim()}`, {
        variant: 'success',
      });
      onExpanded?.(newSize.trim());
      onClose();
    } catch (e: unknown) {
      enqueueSnackbar(
        `Could not expand PVC ${pvcName}: ${e instanceof Error ? e.message : String(e)}`,
        { variant: 'error' }
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Expand disk {diskName}</DialogTitle>
      <DialogContent>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 3 }}>
            <CircularProgress size={28} />
          </Box>
        ) : loadError ? (
          <Alert severity="error">
            Could not read PVC {pvcName}: {loadError}
          </Alert>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <Typography variant="body2">
              PVC <strong>{pvcName}</strong>
              {storageClass && (
                <>
                  {' '}
                  (storage class <strong>{storageClass}</strong>)
                </>
              )}
              : requested <strong>{formatStorage(requested) || '-'}</strong>, current size{' '}
              <strong>{formatStorage(capacity) || '-'}</strong>
            </Typography>
            {canExpand === false && (
              <Alert severity="error">
                Storage class {storageClass} does not allow volume expansion (allowVolumeExpansion
                is not true), so this disk cannot be grown.
              </Alert>
            )}
            {canExpand === null && storageClass && (
              <Alert severity="info">
                Could not check whether storage class {storageClass} allows expansion. If it does
                not, the cluster will refuse the change.
              </Alert>
            )}
            {resizing && (
              <Alert severity="warning">
                A resize of this PVC is still in progress ({resizing}).
              </Alert>
            )}
            <TextField
              label="New size"
              size="small"
              value={newSize}
              onChange={e => {
                setNewSize(e.target.value);
                setTouched(true);
              }}
              error={showSizeError}
              helperText={
                showSizeError
                  ? sizeError
                  : `Larger than ${formatStorage(requested) || 'the current size'}, e.g. ${
                      isNaN(oldBytes) ? '40Gi' : ceilGi(oldBytes + 10 * UNITS.Gi)
                    }`
              }
              disabled={canExpand === false}
              inputProps={{ 'aria-label': 'New size' }}
            />
            <Alert severity="info">
              The PVC is changed now, not when you save the VM. Disks can only grow. The guest sees
              the new size at once when the ExpandDisks feature gate is on, otherwise after a
              restart. Then grow the partition and filesystem inside the guest
              {isOsDisk ? ' (for the OS disk, e.g. growpart and resize2fs or xfs_growfs)' : ''}.
            </Alert>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={expand}
          disabled={loading || !!loadError || !!sizeError || canExpand === false || saving}
        >
          {saving ? 'Expanding…' : 'Expand'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
