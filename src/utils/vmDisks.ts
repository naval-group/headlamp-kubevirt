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
 * OS disk names: a "root", "rootdisk", "rootfs", "boot" or "bootdisk" word anywhere in the name,
 * between "-", "_" or "." (e.g. "vm-root", "root-disk", "os-rootfs-vol"). Names in which these are
 * only part of a word, like "bootstrap-data", are not OS disks.
 */
const OS_DISK_NAME = /(^|[-_.])(root|rootdisk|rootfs|boot|bootdisk)([-_.]|$)/;

/**
 * Whether a volume is shown in the boot or cloud-init sections instead of the additional-disk
 * list: the cloud-init volume, the form's own boot disk ("rootdisk" or "<vm>-boot-volume") and the
 * volume of the boot DataVolumeTemplate, and OS disks named like "<vm>-root" (the VM's root disk,
 * which the form has always kept out of the list so it cannot be removed by mistake). Other names
 * that only contain "root" or "boot" (e.g. "bootstrap-data") are additional disks.
 */
export function isBootOrCloudInitVolume(volume: Obj, dvts: Obj[] = []): boolean {
  if (isCloudInitVolume(volume)) return true;
  const name: string = volume?.name || '';
  if (name === 'cloudinitdisk' || name.endsWith('-boot-volume') || OS_DISK_NAME.test(name)) {
    return true;
  }
  // Only the one boot DataVolumeTemplate (the first, as in the boot section): other disks
  // cloned from a DataSource are additional disks
  const dvName = volume?.dataVolume?.name;
  const bootDvt = dvts.find(isBootDvt);
  return !!dvName && bootDvt?.metadata?.name === dvName;
}

/** A cloud-init volume: edited in the User Data section, not in the disk list. */
export function isCloudInitVolume(volume: Obj): boolean {
  return !!(volume?.cloudInitNoCloud || volume?.cloudInitConfigDrive);
}

/**
 * The name of the disk the VM boots from: the disk or LUN with the lowest bootOrder, else the
 * first disk or LUN (KubeVirt boots the disks in order when none has a bootOrder). CD-ROMs are
 * skipped: an install ISO may boot first, but the OS lives on a disk.
 */
export function osDiskName(templateSpec: Obj | undefined): string | undefined {
  const devices: Obj[] = (templateSpec?.domain?.devices?.disks || []).filter(
    (d: Obj) => d && d.cdrom === undefined
  );
  const ordered = devices.filter(d => typeof d.bootOrder === 'number');
  if (ordered.length) {
    return ordered.reduce((a, b) => (b.bootOrder < a.bootOrder ? b : a)).name;
  }
  return devices[0]?.name;
}

/** The PVC behind a volume (a DataVolume's PVC has the DataVolume's name), if any. */
export function volumePvcName(volume: Obj | undefined): string | undefined {
  return volume?.dataVolume?.name || volume?.persistentVolumeClaim?.claimName || undefined;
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

interface DiskStorage {
  size?: string;
  storageClass?: string;
  accessMode?: string;
  volumeMode?: string;
  preallocation?: boolean;
}

/**
 * A DataVolumeTemplate with the storage settings changed between `before` and `after` applied.
 * Settings the user did not change are not written, so a template that leaves the access and
 * volume mode to the StorageProfile keeps doing so. The source and every other field are kept;
 * an older template with `spec.pvc` instead of `spec.storage` is changed in `spec.pvc`.
 */
export function withDvtStorage(dvt: Obj, before: DiskStorage, after: DiskStorage): Obj {
  const key = dvt.spec?.pvc && !dvt.spec?.storage ? 'pvc' : 'storage';
  const storage: Obj = { ...(dvt.spec?.[key] || {}) };
  const changed = (k: keyof DiskStorage) => (before[k] || undefined) !== (after[k] || undefined);
  if (changed('size')) {
    storage.resources = {
      ...(storage.resources || {}),
      requests: { ...(storage.resources?.requests || {}), storage: after.size || '10Gi' },
    };
  }
  if (changed('storageClass')) {
    if (after.storageClass && after.storageClass !== '-') {
      storage.storageClassName = after.storageClass;
    } else delete storage.storageClassName;
  }
  if (changed('accessMode') && after.accessMode) storage.accessModes = [after.accessMode];
  if (changed('volumeMode') && after.volumeMode) storage.volumeMode = after.volumeMode;
  const spec: Obj = { ...(dvt.spec || {}), [key]: storage };
  if (changed('preallocation')) {
    if (after.preallocation) spec.preallocation = true;
    else delete spec.preallocation;
  }
  return { ...dvt, spec };
}
