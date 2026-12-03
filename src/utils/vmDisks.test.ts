import { describe, expect, it } from 'vitest';
import {
  diskSourceChanged,
  diskStorageChanged,
  dvtsAfterRemovingVolume,
  isBootOrCloudInitVolume,
  osDiskName,
  updateDiskDevice,
  volumePvcName,
  withDvtStorage,
} from './vmDisks';

describe('isBootOrCloudInitVolume', () => {
  const dvts = [
    { metadata: { name: 'vm-a-root' }, spec: { sourceRef: { name: 'fedora' } } },
    { metadata: { name: 'vm-a-data' }, spec: { source: { blank: {} } } },
  ];
  it('recognises cloud-init, the form boot disk and the boot DataVolumeTemplate volume', () => {
    expect(isBootOrCloudInitVolume({ name: 'cloudinitdisk' })).toBe(true);
    expect(isBootOrCloudInitVolume({ name: 'x', cloudInitNoCloud: {} })).toBe(true);
    expect(isBootOrCloudInitVolume({ name: 'rootdisk', containerDisk: {} })).toBe(true);
    expect(isBootOrCloudInitVolume({ name: 'vm-a-boot-volume' })).toBe(true);
    expect(isBootOrCloudInitVolume({ name: 'os', dataVolume: { name: 'vm-a-root' } }, dvts)).toBe(
      true
    );
  });
  it('keeps OS disks named like <vm>-root out of the list', () => {
    for (const name of [
      'root',
      'fw1-root',
      'vm_rootdisk',
      'boot',
      'vm-a-bootdisk',
      'root-disk',
      'rootfs',
      'os-root-vol',
    ]) {
      expect(isBootOrCloudInitVolume({ name, persistentVolumeClaim: {} })).toBe(true);
    }
  });
  it('lists other disks even when their name contains root or boot', () => {
    expect(isBootOrCloudInitVolume({ name: 'bootstrap-data', persistentVolumeClaim: {} })).toBe(
      false
    );
    expect(isBootOrCloudInitVolume({ name: 'rooted-data', emptyDisk: {} })).toBe(false);
    // A second disk cloned from a DataSource is not the boot disk
    const twoSourceRefs = [
      dvts[0],
      { metadata: { name: 'vm-a-drivers' }, spec: { sourceRef: {} } },
    ];
    expect(
      isBootOrCloudInitVolume(
        { name: 'drivers', dataVolume: { name: 'vm-a-drivers' } },
        twoSourceRefs
      )
    ).toBe(false);
    expect(isBootOrCloudInitVolume({ name: 'data', dataVolume: { name: 'vm-a-data' } }, dvts)).toBe(
      false
    );
  });
});

describe('updateDiskDevice', () => {
  it('keeps bootOrder, cache, io and the device kind', () => {
    const lun = {
      name: 'pg',
      lun: { bus: 'scsi', reservation: true },
      bootOrder: 2,
      cache: 'none',
    };
    expect(updateDiskDevice(lun, { name: 'pg' })).toEqual(lun);
    expect(updateDiskDevice(lun, { name: 'pg', bus: 'virtio' })).toEqual({
      ...lun,
      lun: { bus: 'virtio', reservation: true },
    });
  });
  it('sets or removes serial and boot order only when asked', () => {
    const d = { name: 'd', disk: { bus: 'virtio' }, serial: 'S1', bootOrder: 1, io: 'native' };
    expect(updateDiskDevice(d, { name: 'd', serial: null, bootOrder: null })).toEqual({
      name: 'd',
      disk: { bus: 'virtio' },
      io: 'native',
    });
    expect(updateDiskDevice(undefined, { name: 'n', bus: 'sata', serial: 'X' })).toEqual({
      name: 'n',
      disk: { bus: 'sata' },
      serial: 'X',
    });
  });
});

describe('dvtsAfterRemovingVolume', () => {
  const dvts = [{ metadata: { name: 'vm-a-data' } }, { metadata: { name: 'other' } }];
  it('removes the DVT the volume uses (by DataVolume name, not disk name)', () => {
    const vol = { name: 'data', dataVolume: { name: 'vm-a-data' } };
    expect(dvtsAfterRemovingVolume(vol, [vol], dvts)).toEqual([{ metadata: { name: 'other' } }]);
  });
  it('keeps it while another volume uses it, and ignores non-DataVolume volumes', () => {
    const a = { name: 'a', dataVolume: { name: 'vm-a-data' } };
    const b = { name: 'b', dataVolume: { name: 'vm-a-data' } };
    expect(dvtsAfterRemovingVolume(a, [a, b], dvts)).toBe(dvts);
    expect(dvtsAfterRemovingVolume({ name: 'p', persistentVolumeClaim: {} }, [], dvts)).toBe(dvts);
  });
});

describe('diskSourceChanged / diskStorageChanged', () => {
  const disk = {
    name: 'd',
    sourceType: 'clone',
    sourceDetail: 'golden',
    bus: 'virtio',
    size: '10Gi',
  };
  it('ignores device-only changes', () => {
    expect(diskSourceChanged(disk, { ...disk, bus: 'sata', name: 'e' })).toBe(false);
    expect(diskStorageChanged(disk, { ...disk, bus: 'sata' })).toBe(false);
  });
  it('sees source and storage changes, treating empty and missing as the same', () => {
    expect(diskSourceChanged(disk, { ...disk, sourceDetail: 'other' })).toBe(true);
    expect(diskSourceChanged(disk, { ...disk, dataVolumeUrl: '' })).toBe(false);
    expect(diskStorageChanged(disk, { ...disk, size: '50Gi' })).toBe(true);
  });
});

describe('withDvtStorage', () => {
  const dvt = {
    metadata: { name: 'vm-d' },
    spec: {
      source: { pvc: { name: 'golden', namespace: 'img' } },
      storage: { resources: { requests: { storage: '10Gi' } } },
    },
  };
  const before = { size: '10Gi', accessMode: 'ReadWriteOnce', volumeMode: 'Filesystem' };
  it('writes only what changed, leaving access and volume mode to the StorageProfile', () => {
    expect(withDvtStorage(dvt, before, { ...before, size: '50Gi' })).toEqual({
      metadata: { name: 'vm-d' },
      spec: {
        source: { pvc: { name: 'golden', namespace: 'img' } },
        storage: { resources: { requests: { storage: '50Gi' } } },
      },
    });
    expect(
      withDvtStorage(dvt, before, { ...before, accessMode: 'ReadWriteMany' }).spec.storage
    ).toEqual({ resources: { requests: { storage: '10Gi' } }, accessModes: ['ReadWriteMany'] });
  });
  it('changes spec.pvc of an older template instead of adding spec.storage', () => {
    const old = {
      metadata: { name: 'x' },
      spec: { source: { blank: {} }, pvc: { resources: { requests: { storage: '50Gi' } } } },
    };
    expect(withDvtStorage(old, { size: '50Gi' }, { size: '60Gi' }).spec).toEqual({
      source: { blank: {} },
      pvc: { resources: { requests: { storage: '60Gi' } } },
    });
  });
});

describe('osDiskName', () => {
  const spec = (disks: Record<string, unknown>[]) => ({ domain: { devices: { disks } } });
  it('is the disk or LUN with the lowest boot order, not a CD-ROM', () => {
    expect(
      osDiskName(
        spec([
          { name: 'iso', cdrom: {}, bootOrder: 1 },
          { name: 'data', disk: {}, bootOrder: 3 },
          { name: 'sys', disk: {}, bootOrder: 2 },
        ])
      )
    ).toBe('sys');
  });
  it('is the first disk when none has a boot order', () => {
    expect(
      osDiskName(
        spec([
          { name: 'iso', cdrom: {} },
          { name: 'a', disk: {} },
          { name: 'b', lun: {} },
        ])
      )
    ).toBe('a');
  });
  it('is undefined without disks', () => {
    expect(osDiskName(undefined)).toBeUndefined();
  });
});

describe('volumePvcName', () => {
  it('is the DataVolume or PVC claim name', () => {
    expect(volumePvcName({ name: 'x', dataVolume: { name: 'dv' } })).toBe('dv');
    expect(volumePvcName({ name: 'x', persistentVolumeClaim: { claimName: 'c' } })).toBe('c');
    expect(volumePvcName({ name: 'x', emptyDisk: {} })).toBeUndefined();
  });
});
