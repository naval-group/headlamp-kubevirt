import { describe, expect, it } from 'vitest';
import { buildLaunchTemplate, withVmDataVolumeNames } from './launchTemplate';

function makeVm(): Record<string, any> {
  return {
    apiVersion: 'kubevirt.io/v1',
    kind: 'VirtualMachine',
    metadata: { name: 'vm-a', namespace: 'tenant-a', uid: 'uid-1', resourceVersion: '5' },
    spec: {
      dataVolumeTemplates: [
        {
          metadata: { name: 'vm-a-root' },
          spec: { sourceRef: { kind: 'DataSource', name: 'os-a' } },
        },
        { metadata: { name: 'vm-a-data' }, spec: { source: { blank: {} } } },
        { metadata: { name: 'scratch' }, spec: { source: { blank: {} } } },
      ],
      template: {
        spec: {
          domain: {
            firmware: {
              uuid: '11111111-2222-3333-4444-555555555555',
              serial: 'serial-a',
              bootloader: { efi: { secureBoot: true, persistent: true } },
            },
            devices: {
              disks: [{ name: 'root' }, { name: 'data' }, { name: 'scratch' }],
              interfaces: [{ name: 'default', macAddress: '02:00:00:00:00:01', masquerade: {} }],
            },
          },
          volumes: [
            { name: 'root', dataVolume: { name: 'vm-a-root' } },
            { name: 'data', dataVolume: { name: 'vm-a-data', hotpluggable: true } },
            { name: 'scratch', persistentVolumeClaim: { claimName: 'scratch' } },
          ],
        },
      },
    },
  };
}

describe('buildLaunchTemplate', () => {
  it('keeps firmware but drops the per-VM uuid and serial', () => {
    const vm = buildLaunchTemplate(makeVm()) as any;
    expect(vm.spec.template.spec.domain.firmware).toEqual({
      bootloader: { efi: { secureBoot: true, persistent: true } },
    });
  });

  it('removes firmware when only identity fields were set', () => {
    const src = makeVm();
    src.spec.template.spec.domain.firmware = { uuid: '11111111-2222-3333-4444-555555555555' };
    const vm = buildLaunchTemplate(src) as any;
    expect(vm.spec.template.spec.domain.firmware).toBeUndefined();
  });

  it('renames every DataVolumeTemplate and the volumes that reference them', () => {
    const src = makeVm();
    const vm = buildLaunchTemplate(src) as any;

    const dvtNames = vm.spec.dataVolumeTemplates.map((d: any) => d.metadata.name);
    expect(dvtNames).toEqual(['vm-a-copy-boot-volume', 'vm-a-copy-data', 'vm-a-copy-scratch']);
    for (const name of dvtNames) {
      expect(src.spec.dataVolumeTemplates.map((d: any) => d.metadata.name)).not.toContain(name);
    }

    expect(vm.spec.template.spec.volumes).toEqual([
      { name: 'vm-a-copy-boot-volume', dataVolume: { name: 'vm-a-copy-boot-volume' } },
      { name: 'data', dataVolume: { name: 'vm-a-copy-data', hotpluggable: true } },
      { name: 'scratch', persistentVolumeClaim: { claimName: 'vm-a-copy-scratch' } },
    ]);
    expect(vm.spec.template.spec.domain.devices.disks.map((d: any) => d.name)).toEqual([
      'vm-a-copy-boot-volume',
      'data',
      'scratch',
    ]);
  });

  it('boots from a containerDisk: no data disk becomes the boot volume', () => {
    const src = makeVm();
    src.spec.dataVolumeTemplates = [
      { metadata: { name: 'vm-a-data' }, spec: { source: { blank: {} } } },
    ];
    src.spec.template.spec.domain.devices.disks = [{ name: 'root' }, { name: 'data' }];
    src.spec.template.spec.volumes = [
      { name: 'root', containerDisk: { image: 'registry.example/os-a:latest' } },
      { name: 'data', dataVolume: { name: 'vm-a-data' } },
    ];
    const vm = buildLaunchTemplate(src) as any;
    expect(vm.spec.dataVolumeTemplates.map((d: any) => d.metadata.name)).toEqual([
      'vm-a-copy-data',
    ]);
    expect(vm.spec.template.spec.volumes).toEqual([
      { name: 'root', containerDisk: { image: 'registry.example/os-a:latest' } },
      { name: 'data', dataVolume: { name: 'vm-a-copy-data' } },
    ]);
    expect(vm.spec.template.spec.domain.devices.disks.map((d: any) => d.name)).toEqual([
      'root',
      'data',
    ]);
  });

  it('takes the boot volume from the lowest bootOrder, not the first template', () => {
    const src = makeVm();
    src.spec.template.spec.domain.devices.disks = [
      { name: 'data', bootOrder: 2 },
      { name: 'root', bootOrder: 1 },
      { name: 'scratch' },
    ];
    // The data disk's template comes first
    src.spec.dataVolumeTemplates.reverse();
    const vm = buildLaunchTemplate(src) as any;
    expect(vm.spec.dataVolumeTemplates.map((d: any) => d.metadata.name)).toEqual([
      'vm-a-copy-scratch',
      'vm-a-copy-data',
      'vm-a-copy-boot-volume',
    ]);
    const disks = vm.spec.template.spec.domain.devices.disks;
    expect(disks.find((d: any) => d.bootOrder === 1).name).toBe('vm-a-copy-boot-volume');
    expect(disks.find((d: any) => d.bootOrder === 2).name).toBe('data');
  });

  it('renames a data disk left as "-boot-volume" by an older copy', () => {
    const src = makeVm();
    src.metadata.name = 'vm-b';
    src.spec.dataVolumeTemplates = [
      { metadata: { name: 'vm-b-boot-volume' }, spec: { source: { blank: {} } } },
    ];
    src.spec.template.spec.domain.devices.disks = [{ name: 'root' }, { name: 'data' }];
    src.spec.template.spec.volumes = [
      { name: 'root', containerDisk: { image: 'registry.example/os-a:latest' } },
      { name: 'data', dataVolume: { name: 'vm-b-boot-volume' } },
    ];
    const vm = buildLaunchTemplate(src) as any;
    expect(vm.spec.dataVolumeTemplates[0].metadata.name).toBe('vm-b-copy-volume');
    expect(vm.spec.template.spec.volumes[1].dataVolume.name).toBe('vm-b-copy-volume');
  });

  it('clears MAC addresses and runtime metadata', () => {
    const vm = buildLaunchTemplate(makeVm()) as any;
    expect(vm.metadata).toEqual({
      name: 'vm-a-copy',
      namespace: 'tenant-a',
      labels: {},
      annotations: {},
    });
    expect(vm.spec.template.spec.domain.devices.interfaces[0]).toEqual({
      name: 'default',
      masquerade: {},
    });
  });
});

describe('withVmDataVolumeNames', () => {
  const spec = () => ({
    dataVolumeTemplates: [
      { metadata: { name: 'web1-copy-boot-volume' }, spec: {} },
      { metadata: { name: 'web1-copy-disk-1' }, spec: {} },
      { metadata: { name: 'shared-data' }, spec: {} },
    ],
    template: {
      spec: {
        volumes: [
          { name: 'web1-copy-boot-volume', dataVolume: { name: 'web1-copy-boot-volume' } },
          { name: 'disk-1', dataVolume: { name: 'web1-copy-disk-1' } },
          { name: 'other', dataVolume: { name: 'shared-data' } },
        ],
      },
    },
  });
  it('renames the data disks named after the VM, and their volumes', () => {
    const out = withVmDataVolumeNames(spec(), 'web1-copy', 'web2');
    expect(
      out.dataVolumeTemplates.map((d: { metadata: { name: string } }) => d.metadata.name)
    ).toEqual([
      'web1-copy-boot-volume', // left to the boot logic
      'web2-disk-1',
      'shared-data',
    ]);
    expect(out.template.spec.volumes[1]).toEqual({
      name: 'disk-1',
      dataVolume: { name: 'web2-disk-1' },
    });
    expect(out.template.spec.volumes[2]).toEqual({
      name: 'other',
      dataVolume: { name: 'shared-data' },
    });
  });
  it('changes nothing without a rename', () => {
    const s = spec();
    expect(withVmDataVolumeNames(s, 'web1-copy', 'web1-copy')).toBe(s);
    expect(withVmDataVolumeNames(s, '', 'web2')).toBe(s);
  });
});
