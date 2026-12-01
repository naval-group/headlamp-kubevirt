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
