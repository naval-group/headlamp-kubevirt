import { describe, expect, it } from 'vitest';
import { dvtsAfterRemovingVolume, isBootOrCloudInitVolume, updateDiskDevice } from './vmDisks';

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
  it('lists other disks even when their name contains root or boot', () => {
    expect(isBootOrCloudInitVolume({ name: 'bootstrap-data', persistentVolumeClaim: {} })).toBe(
      false
    );
    expect(isBootOrCloudInitVolume({ name: 'rootfs-backup', emptyDisk: {} })).toBe(false);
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
