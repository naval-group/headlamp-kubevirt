/**
 * Helpers for the VM form's "additional disks": which volumes the form lists, and how an edit or
 * a removal changes the VM's own disk, volume and DataVolumeTemplate objects. Like the network
 * helpers, they keep every field the form does not edit (bootOrder, cache, io, shareable, the
 * device type lun/cdrom, ...).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

/** The DataVolumeTemplate the form treats as the boot source (same rule as the boot section). */
export function isBootDvt(dvt: Obj | undefined): boolean {
  return !!(dvt?.spec?.sourceRef || dvt?.metadata?.name?.endsWith('-boot-volume'));
}

/**
 * Whether a volume is shown in the boot or cloud-init sections instead of the additional-disk
 * list: the cloud-init volume, the form's own boot disk ("rootdisk" or "<vm>-boot-volume") and the
 * volume of the boot DataVolumeTemplate. Other names, even if they contain "root" or "boot"
 * (e.g. "bootstrap-data"), are additional disks.
 */
export function isBootOrCloudInitVolume(volume: Obj, dvts: Obj[] = []): boolean {
  if (volume?.cloudInitNoCloud || volume?.cloudInitConfigDrive) return true;
  const name: string = volume?.name || '';
  if (name === 'cloudinitdisk' || name === 'rootdisk' || name.endsWith('-boot-volume')) return true;
  const dvName = volume?.dataVolume?.name;
  return !!dvName && dvts.some(d => d?.metadata?.name === dvName && isBootDvt(d));
}

/** Device kinds a disk can have; the form only edits the bus of whichever is set. */
const DEVICE_KINDS = ['disk', 'lun', 'cdrom'] as const;

export interface DiskDeviceChanges {
  name: string;
  bus?: string;
  /** undefined = leave as is; '' or null = remove */
  serial?: string | null;
  /** undefined = leave as is; null = remove */
  bootOrder?: number | null;
}

/**
 * The disk device after an edit: the VM's own device with only name, bus, serial and boot order
 * changed. A lun or cdrom stays a lun or cdrom.
 */
export function updateDiskDevice(original: Obj | undefined, changes: DiskDeviceChanges): Obj {
  const out: Obj = { ...(original || {}) };
  out.name = changes.name;
  const kind = DEVICE_KINDS.find(k => out[k] !== undefined) || 'disk';
  if (changes.bus !== undefined || out[kind] === undefined) {
    out[kind] = { ...(out[kind] || {}), bus: changes.bus || out[kind]?.bus || 'virtio' };
  }
  if (changes.serial !== undefined) {
    if (changes.serial) out.serial = changes.serial;
    else delete out.serial;
  }
  if (changes.bootOrder !== undefined) {
    if (changes.bootOrder) out.bootOrder = changes.bootOrder;
    else delete out.bootOrder;
  }
  return out;
}

/**
 * DataVolumeTemplates left after removing `volume`: its DataVolumeTemplate (matched by the
 * DataVolume name the volume uses, not by the disk name) is removed, unless another volume of
 * the VM still uses it.
 */
export function dvtsAfterRemovingVolume(volume: Obj, volumes: Obj[], dvts: Obj[]): Obj[] {
  const dvName = volume?.dataVolume?.name;
  if (!dvName) return dvts;
  const stillUsed = volumes.some(v => v !== volume && v?.dataVolume?.name === dvName);
  if (stillUsed) return dvts;
  return dvts.filter(d => d?.metadata?.name !== dvName);
}
