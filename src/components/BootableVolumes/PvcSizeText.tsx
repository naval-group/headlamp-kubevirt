import { Tooltip, Typography } from '@mui/material';
import { PvcSize } from '../../hooks/usePvcSizes';
import { formatStorage, storageBytes } from '../VirtualMachines/ExpandPvcDialog';

/**
 * Whether the PVC was expanded beyond the size CDI created it with: the DataVolume's size plus
 * CDI's filesystem overhead (a filesystem PVC for a 30Gi disk with 25% overhead is 37.5Gi).
 * False when the overhead is unknown.
 */
export function isExpanded(dvSize: string, pvc: PvcSize | undefined): boolean {
  const req = storageBytes(pvc?.requested);
  const created = storageBytes(dvSize);
  if (isNaN(req) || isNaN(created) || pvc?.overhead === undefined) return false;
  // 1 MiB of slack for rounding of the size CDI computed
  return req > created * (1 + pvc.overhead) + 2 ** 20;
}

/**
 * A DataVolume's current size: its PVC's capacity (or requested size while that is still
 * growing), with the size the DataVolume was created with when they differ.
 */
export default function PvcSizeText({ dvSize, pvc }: { dvSize: string; pvc?: PvcSize }) {
  if (!pvc?.capacity && !pvc?.requested) return <>{dvSize}</>;
  const current = formatStorage(pvc.resizing ? pvc.requested : pvc.capacity || pvc.requested);
  return (
    <Tooltip
      title={
        `PVC capacity ${formatStorage(pvc.capacity) || '-'}, requested ${
          formatStorage(pvc.requested) || '-'
        }. ` +
        `The DataVolume was created with ${dvSize}; CDI never changes that value, and a ` +
        'filesystem PVC is larger than the disk because of CDI filesystem overhead.'
      }
    >
      <span>
        {current}
        {pvc.resizing && (
          <Typography component="span" variant="caption" color="warning.main">
            {' '}
            (resizing)
          </Typography>
        )}
        {isExpanded(dvSize, pvc) && (
          <Typography component="span" variant="caption" color="text.secondary">
            {' '}
            (created {dvSize})
          </Typography>
        )}
      </span>
    </Tooltip>
  );
}
