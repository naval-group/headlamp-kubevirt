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
 * volume of the boot DataVolumeTemplate, and OS disks named like "<vm>-root" (the VM's root disk,
 * which the form has always kept out of the list so it cannot be removed by mistake). Other names
 * that only contain "root" or "boot" (e.g. "bootstrap-data") are additional disks.
 */
/** OS disk names: "root", "rootdisk", "boot", "bootdisk", alone or after a "-"/"_" prefix. */
const OS_DISK_NAME = /(^|[-_])(root|rootdisk|boot|bootdisk)$/;

export function isBootOrCloudInitVolume(volume: Obj, dvts: Obj[] = []): boolean {
  if (volume?.cloudInitNoCloud || volume?.cloudInitConfigDrive) return true;
  const name: string = volume?.name || '';
  if (name === 'cloudinitdisk' || name.endsWith('-boot-volume') || OS_DISK_NAME.test(name)) {
    return true;
  }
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

/** The disk form fields that select where a disk's data comes from. */
const SOURCE_FIELDS = [
  'sourceType',
  'sourceDetail',
  'sourceNamespace',
  'dataVolumeSourceType',
  'dataVolumeUrl',
] as const;

/** The disk form fields that size and place a new DataVolume. */
const STORAGE_FIELDS = [
  'size',
  'storageClass',
  'accessMode',
  'volumeMode',
  'preallocation',
] as const;

function differs(a: Obj, b: Obj, keys: readonly string[]): boolean {
  return keys.some(k => (a[k] || undefined) !== (b[k] || undefined));
}

/** Whether a disk edit changed the disk's source (the volume and DataVolume must be rebuilt). */
export function diskSourceChanged(before: Obj, after: Obj): boolean {
  return differs(before, after, SOURCE_FIELDS);
}

/** Whether a disk edit changed the size or storage settings. */
export function diskStorageChanged(before: Obj, after: Obj): boolean {
  return differs(before, after, STORAGE_FIELDS);
}

/**
 * A DataVolumeTemplate with the disk form's size and storage settings applied; its source and
 * every other field are kept.
 */
export function withDvtStorage(
  dvt: Obj,
  disk: {
    size?: string;
    storageClass?: string;
    accessMode?: string;
    volumeMode?: string;
    preallocation?: boolean;
  }
): Obj {
  const storage: Obj = { ...(dvt.spec?.storage || {}) };
  storage.resources = {
    ...(storage.resources || {}),
    requests: { ...(storage.resources?.requests || {}), storage: disk.size || '10Gi' },
  };
  if (disk.storageClass && disk.storageClass !== '-') storage.storageClassName = disk.storageClass;
  else delete storage.storageClassName;
  if (disk.accessMode) storage.accessModes = [disk.accessMode];
  if (disk.volumeMode) storage.volumeMode = disk.volumeMode;
  const spec: Obj = { ...(dvt.spec || {}), storage };
  if (disk.preallocation) spec.preallocation = true;
  else delete spec.preallocation;
  return { ...dvt, spec };
}
