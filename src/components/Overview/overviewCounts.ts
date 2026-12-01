/**
 * VM counts for the Overview: status buckets.
 */

export type VMStatusBucket = 'running' | 'stopped' | 'error' | 'migrating' | 'paused';

/** KubeVirt printableStatus values (lower case) of a VM that failed or cannot start. */
const ERROR_STATUSES = new Set([
  'crashloopbackoff',
  'errimagepull',
  'imagepullbackoff',
  'errorunschedulable',
  'errorpvcnotfound',
  'datavolumeerror',
  'unknown',
]);

/** Overview status bucket of a VM's printableStatus. Transitional states count as stopped. */
export function vmStatusBucket(printableStatus?: string): VMStatusBucket {
  const status = printableStatus?.toLowerCase();
  if (status === 'running') return 'running';
  if (status === 'paused') return 'paused';
  if (status === 'migrating') return 'migrating';
  if (
    status &&
    (ERROR_STATUSES.has(status) || status.includes('error') || status.includes('failed'))
  ) {
    return 'error';
  }
  return 'stopped';
}
