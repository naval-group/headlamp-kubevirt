/**
 * Changes the VM form makes to `domain.cpu` and `domain.firmware`. Each one changes only its
 * own fields and keeps the rest (CPU model, features, dedicatedCpuPlacement, numa, ...;
 * firmware uuid and serial, which the guest sees as its machine identity).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

/** `cpu` with a new topology; fields not given are left as they are. */
export function withCpuTopology(
  cpu: Obj | undefined,
  topology: { cores?: number; sockets?: number; threads?: number }
): Obj {
  const out: Obj = { ...(cpu || {}) };
  for (const key of ['cores', 'sockets', 'threads'] as const) {
    if (topology[key] !== undefined) out[key] = topology[key];
  }
  // KubeVirt rejects more sockets than maxSockets (CPU hotplug): raise it if needed
  if (out.maxSockets !== undefined && (out.sockets ?? 1) > out.maxSockets) {
    out.maxSockets = out.sockets;
  }
  return out;
}

/**
 * `cpu` for the simple vCPU field: `vcpus` cores on one socket with one thread. Sockets and threads
 * are removed (else the VM would get cores x sockets x threads vCPUs, not the number shown); model,
 * features and the other fields are kept. A CPU-hotplug layout scales sockets instead.
 */
export function withSimpleVcpus(cpu: Obj | undefined, vcpus: number): Obj {
  const c = cpu || {};
  // A CPU-hotplug layout (maxSockets set, one core and one thread per socket) scales sockets, so
  // the change can be hot-plugged; maxSockets is raised if needed (KubeVirt rejects more sockets
  // than maxSockets). Any other layout gets cores: guests such as Windows client editions use
  // only 1-2 sockets.
  if (c.maxSockets !== undefined && (c.cores ?? 1) === 1 && (c.threads ?? 1) === 1) {
    return { ...c, sockets: vcpus, maxSockets: Math.max(c.maxSockets, vcpus) };
  }
  const out: Obj = { ...c, cores: vcpus };
  delete out.sockets;
  delete out.threads;
  return out;
}

/**
 * `cpu` with `vcpus` laid out the way a preference's preferredCPUTopology asks (KubeVirt's
 * default when it names none: sockets). KubeVirt checks a preference's CPU requirement only in
 * that dimension: windows.2k25 (sockets) rejects `cores: 2` as "0 vCPU provided as sockets".
 * The other dimensions are set to 1, as the spread and any checks multiply them.
 */
export function withPreferenceVcpus(
  cpu: Obj | undefined,
  vcpus: number,
  preferenceCpu: { preferredCPUTopology?: string; spreadOptions?: { across?: string } } | undefined
): Obj {
  const out: Obj = { ...(cpu || {}) };
  const t = (preferenceCpu?.preferredCPUTopology || 'sockets').replace(/^prefer/, '').toLowerCase();
  // spread multiplies sockets x cores (default), cores x threads, or all three
  const spreadCoresThreads = preferenceCpu?.spreadOptions?.across === 'CoresThreads';
  const layout =
    t === 'cores'
      ? { cores: vcpus }
      : t === 'threads'
      ? { threads: vcpus }
      : t === 'any'
      ? { cores: vcpus, sockets: 1, threads: 1 }
      : t === 'spread' && spreadCoresThreads
      ? { cores: vcpus, threads: 1 }
      : t === 'spread'
      ? { sockets: vcpus, cores: 1, threads: 1 }
      : { sockets: vcpus };
  delete out.sockets;
  delete out.cores;
  delete out.threads;
  Object.assign(out, layout);
  if (out.maxSockets !== undefined && out.sockets !== undefined) {
    out.maxSockets = Math.max(out.maxSockets, out.sockets);
  }
  return out;
}

const NESTED_FEATURES = ['vmx', 'svm'];

/**
 * `cpu` with nested virtualization switched on or off. The Intel (vmx) and AMD (svm) features
 * are added with policy "optional": with "require", KubeVirt only schedules the VM on nodes that
 * have both, which no node has. Other CPU features are kept.
 */
export function withNestedVirtualization(cpu: Obj | undefined, enabled: boolean): Obj {
  const out: Obj = { ...(cpu || {}) };
  const others = ((out.features || []) as Obj[]).filter(f => !NESTED_FEATURES.includes(f?.name));
  const features = enabled
    ? [...others, ...NESTED_FEATURES.map(name => ({ name, policy: 'optional' }))]
    : others;
  if (features.length) out.features = features;
  else delete out.features;
  return out;
}

export type FirmwareType = 'bios' | 'uefi' | 'uefi-secure';

/**
 * The firmware type of a VM. KubeVirt enables Secure Boot on EFI unless `secureBoot` is false, so
 * `efi: {}` is UEFI with Secure Boot.
 */
export function readFirmwareType(firmware: Obj | undefined): FirmwareType {
  const efi = firmware?.bootloader?.efi;
  if (!efi) return 'bios';
  return efi.secureBoot === false ? 'uefi' : 'uefi-secure';
}

/** `firmware` with a BIOS or UEFI bootloader; uuid, serial and other firmware fields are kept. */
export function withFirmwareType(firmware: Obj | undefined, type: FirmwareType): Obj | undefined {
  const out: Obj = { ...(firmware || {}) };
  if (type === 'bios') {
    delete out.bootloader;
  } else {
    const efi = out.bootloader?.efi || {};
    out.bootloader = { efi: { ...efi, secureBoot: type === 'uefi-secure' } };
  }
  return Object.keys(out).length ? out : undefined;
}

/** `firmware` with persistent EFI variables on or off; everything else is kept. */
export function withEfiPersistent(firmware: Obj | undefined, enabled: boolean): Obj {
  const out: Obj = { ...(firmware || {}) };
  const efi: Obj = { ...(out.bootloader?.efi || {}) };
  if (enabled) efi.persistent = true;
  else delete efi.persistent;
  out.bootloader = { ...(out.bootloader || {}), efi };
  return out;
}
