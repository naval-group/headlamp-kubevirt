import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { useState } from 'react';
import usePolling from './usePolling';

export interface PvcSize {
  /** spec.resources.requests.storage: what the PVC asks for (raised when a disk is expanded) */
  requested?: string;
  /** status.capacity.storage: what the storage actually provides */
  capacity?: string;
  /** 'Resizing' or 'FileSystemResizePending' while an expansion is in progress */
  resizing?: string;
  /** CDI filesystem overhead of the PVC (0.25 = 25%): 0 for block volumes; undefined if unknown */
  overhead?: number;
}

/** CDI filesystem overhead for a storage class, from the CDIConfig status (undefined if unknown). */
export function filesystemOverhead(
  cdiStatus: { global?: string; storageClass?: Record<string, string> } | undefined,
  storageClass: string | undefined
): number | undefined {
  const raw = (storageClass && cdiStatus?.storageClass?.[storageClass]) || cdiStatus?.global;
  const value = raw === undefined ? NaN : parseFloat(raw);
  return isNaN(value) ? undefined : value;
}

/** Key of a PVC in the map returned by usePvcSizes. */
export const pvcKey = (namespace: string, name: string) => `${namespace}/${name}`;

/**
 * Sizes of the PVCs in the given namespaces, refreshed every 30 s. A DataVolume never changes
 * its own size (CDI rejects spec updates), so its current size is its PVC's: expanding a disk
 * raises the PVC's request. Namespaces whose PVCs cannot be listed are skipped.
 */
export default function usePvcSizes(namespaces: string[]): Map<string, PvcSize> {
  const [sizes, setSizes] = useState<Map<string, PvcSize>>(new Map());
  const unique = [...new Set(namespaces.filter(Boolean))].sort();

  usePolling(
    async cancelled => {
      const next = new Map<string, PvcSize>();
      // CDI makes a filesystem PVC larger than its DataVolume by this overhead
      let cdiOverhead: { global?: string; storageClass?: Record<string, string> } | undefined;
      try {
        const cdiConfig = await ApiProxy.request('/apis/cdi.kubevirt.io/v1beta1/cdiconfigs/config');
        cdiOverhead = cdiConfig?.status?.filesystemOverhead;
      } catch {
        // Not readable (namespace-scoped users): expansions are then not labelled as such
      }
      await Promise.all(
        unique.map(async ns => {
          try {
            const list = await ApiProxy.request(`/api/v1/namespaces/${ns}/persistentvolumeclaims`);
            for (const pvc of list?.items || []) {
              const pending = (pvc?.status?.conditions || []).find(
                (c: { type?: string; status?: string }) =>
                  ['Resizing', 'FileSystemResizePending'].includes(c.type || '') &&
                  c.status === 'True'
              );
              next.set(pvcKey(ns, pvc?.metadata?.name), {
                requested: pvc?.spec?.resources?.requests?.storage,
                capacity: pvc?.status?.capacity?.storage,
                resizing: pending?.type,
                overhead:
                  pvc?.spec?.volumeMode === 'Block'
                    ? 0
                    : filesystemOverhead(cdiOverhead, pvc?.spec?.storageClassName),
              });
            }
          } catch {
            // No access to this namespace's PVCs: show the DataVolume's own size only
          }
        })
      );
      if (!cancelled()) setSizes(next);
    },
    30000,
    [unique.join(',')],
    unique.length > 0
  );

  return sizes;
}
