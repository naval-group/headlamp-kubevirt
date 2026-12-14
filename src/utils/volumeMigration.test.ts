import { describe, expect, it } from 'vitest';
import { buildVolumeReplacementPatch, VolumeReplacement } from './volumeMigration';

function makeVm(volumes: any[], resourceVersion = '42') {
  return {
    metadata: { name: 'vm-a', namespace: 'tenant-a', resourceVersion },
    spec: {
      dataVolumeTemplates: [{ metadata: { name: 'disk-a' } }, { metadata: { name: 'disk-b' } }],
      template: { spec: { volumes } },
    },
  };
}

function replacement(volumeName: string, pvcName: string): VolumeReplacement {
  const migrationDvtName = `${pvcName}-wxb-abcde`;
  return { volumeName, pvcName, migrationDvtName, dvt: { metadata: { name: migrationDvtName } } };
}

describe('buildVolumeReplacementPatch', () => {
  it('sends the resourceVersion of the VM it was built from', () => {
    const vm = makeVm([{ name: 'root', dataVolume: { name: 'disk-a' } }]);
    const patch = buildVolumeReplacementPatch(vm, [replacement('root', 'disk-a')], {
      migrate: true,
    });
    expect(patch.metadata.resourceVersion).toBe('42');
  });

  it('keeps hotpluggable on DataVolume and PVC backed volumes', () => {
    const vm = makeVm([
      { name: 'root', dataVolume: { name: 'disk-a' } },
      { name: 'hot-dv', dataVolume: { name: 'disk-b', hotpluggable: true } },
      { name: 'hot-pvc', persistentVolumeClaim: { claimName: 'pvc-c', hotpluggable: true } },
    ]);
    const patch = buildVolumeReplacementPatch(
      vm,
      [replacement('hot-dv', 'disk-b'), replacement('hot-pvc', 'pvc-c')],
      { migrate: true }
    );
    expect(patch.spec.template.spec.volumes).toEqual([
      { name: 'root', dataVolume: { name: 'disk-a' } },
      { name: 'hot-dv', dataVolume: { name: 'disk-b-wxb-abcde', hotpluggable: true } },
      { name: 'hot-pvc', dataVolume: { name: 'pvc-c-wxb-abcde', hotpluggable: true } },
    ]);
  });

  it('keeps volumes and DVTs it does not replace, and swaps the replaced DVT', () => {
    const vm = makeVm([
      { name: 'root', dataVolume: { name: 'disk-a' } },
      { name: 'data', dataVolume: { name: 'disk-b' } },
      { name: 'cloudinit', cloudInitNoCloud: { userData: '#cloud-config' } },
    ]);
    const patch = buildVolumeReplacementPatch(vm, [replacement('data', 'disk-b')], {
      migrate: true,
    });
    expect(patch.spec.updateVolumesStrategy).toBe('Migration');
    expect(patch.spec.dataVolumeTemplates.map(d => d.metadata?.name)).toEqual([
      'disk-a',
      'disk-b-wxb-abcde',
    ]);
    expect(patch.spec.template.spec.volumes[0]).toBe(vm.spec.template.spec.volumes[0]);
    expect(patch.spec.template.spec.volumes[2]).toBe(vm.spec.template.spec.volumes[2]);
  });

  it('does not set updateVolumesStrategy for a clone', () => {
    const vm = makeVm([{ name: 'root', dataVolume: { name: 'disk-a' } }]);
    const patch = buildVolumeReplacementPatch(vm, [replacement('root', 'disk-a')], {
      migrate: false,
    });
    expect(patch.spec).not.toHaveProperty('updateVolumesStrategy');
  });
});
