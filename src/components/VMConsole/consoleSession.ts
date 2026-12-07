interface ConsoleTarget {
  cluster?: string;
  jsonData?: {
    kind?: string;
    metadata?: { name?: string; namespace?: string; uid?: string };
    status?: { phase?: string; nodeName?: string; printableStatus?: string };
  };
}

/**
 * Identity of a console (serial/VNC) session for a VM or VMI object.
 *
 * Console panels get a new object on every watch event (status, annotations, a CD-ROM
 * insert...). Reconnecting on each of those drops the session and the serial scrollback, so
 * the panels reconnect only when this key changes: another VM, or the guest started, stopped,
 * restarted or moved (migration), which breaks the existing stream anyway.
 */
export function consoleSessionKey(item: ConsoleTarget | null | undefined): string {
  if (!item) return '';
  const json = item.jsonData || {};
  const { name = '', namespace = '' } = json.metadata || {};
  const status = json.status || {};
  let instance: string;
  if (json.kind === 'VirtualMachineInstance') {
    // A VMI is one guest run: its uid changes on restart, nodeName on migration.
    instance = [json.metadata?.uid, status.phase === 'Running', status.nodeName].join(':');
  } else {
    // A VM has no VMI uid/node in its status: use whether it is running.
    // Restart and migration go through Stopping/Starting/Migrating, so they still reconnect.
    instance = String(['Running', 'Paused'].includes(status.printableStatus || ''));
  }
  return [item.cluster || '', namespace, name, instance].join('/');
}
