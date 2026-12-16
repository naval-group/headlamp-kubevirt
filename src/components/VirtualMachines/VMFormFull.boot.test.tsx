import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import VMFormFull from './VMFormFull';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn().mockResolvedValue({ items: [] }) },
  K8s: { useCluster: () => 'site-a' },
}));
vi.mock('../BootableVolumes/DataSource', () => ({ default: { useList: () => ({ items: [] }) } }));
vi.mock('../Preferences/VirtualMachineClusterPreference', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../InstanceTypes/VirtualMachineClusterInstanceType', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../../kubevirt/KubeVirt', () => ({ default: { useList: () => ({ items: [] }) } }));
vi.mock('../NetworkAttachmentDefinitions/NetworkAttachmentDefinition', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../../hooks/useFeatureGate', () => ({ default: () => false }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Resource = Record<string, any>;

/** A VM made outside the form (virtctl/YAML): boot DVT from a DataSource, not named <vm>-boot-volume. */
const externalVM = (): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name: 'vm-a', namespace: 'tenant-a', uid: 'uid-vm-a', resourceVersion: '1' },
  spec: {
    runStrategy: 'Halted',
    dataVolumeTemplates: [
      {
        metadata: { name: 'vm-a-root' },
        spec: {
          sourceRef: { kind: 'DataSource', name: 'fedora', namespace: 'images' },
          storage: { resources: { requests: { storage: '30Gi' } } },
        },
      },
    ],
    template: {
      spec: {
        domain: {
          cpu: { cores: 2 },
          memory: { guest: '2Gi' },
          devices: { disks: [{ name: 'rootdisk', disk: { bus: 'virtio' }, bootOrder: 1 }] },
        },
        volumes: [{ name: 'rootdisk', dataVolume: { name: 'vm-a-root' } }],
      },
    },
  },
});

function renderForm(initial: Resource, editMode: boolean) {
  const latest = { current: initial, changes: 0 };
  function Harness() {
    const [resource, setResource] = useState(initial);
    return (
      <VMFormFull
        resource={resource}
        onChange={r => {
          latest.current = r;
          latest.changes++;
          setResource(r);
        }}
        editMode={editMode}
      />
    );
  }
  render(<Harness />);
  return latest;
}

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull boot volume', { timeout: 15000 }, () => {
  it('does not rename the boot DataVolume or add a disk when editing a VM', () => {
    const vm = externalVM();
    const latest = renderForm(vm, true);
    expect(latest.changes).toBe(0);
    expect(latest.current).toEqual(externalVM());
  });

  it('when creating from a copied VM, renames the boot DVT without adding a second disk', () => {
    const latest = renderForm(externalVM(), false);
    const spec = latest.current.spec;
    expect(spec.dataVolumeTemplates[0].metadata.name).toBe('vm-a-boot-volume');
    expect(spec.template.spec.volumes).toEqual([
      { name: 'rootdisk', dataVolume: { name: 'vm-a-boot-volume' } },
    ]);
    expect(spec.template.spec.domain.devices.disks).toEqual([
      { name: 'rootdisk', disk: { bus: 'virtio' }, bootOrder: 1 },
    ]);
  });

  it('renames the form own boot volume and disk with the VM (boot image picked before the name)', () => {
    const vm = externalVM();
    vm.metadata.name = '';
    vm.spec.dataVolumeTemplates[0].metadata.name = '-boot-volume';
    vm.spec.template.spec.volumes = [
      { name: '-boot-volume', dataVolume: { name: '-boot-volume' } },
    ];
    vm.spec.template.spec.domain.devices.disks = [
      { name: '-boot-volume', disk: { bus: 'virtio' } },
    ];
    const latest = renderForm(vm, false);
    fireEvent.change(screen.getAllByLabelText(/^Name/)[0], { target: { value: 'myvm' } });
    const spec = latest.current.spec;
    expect(spec.dataVolumeTemplates[0].metadata.name).toBe('myvm-boot-volume');
    expect(spec.template.spec.volumes).toEqual([
      { name: 'myvm-boot-volume', dataVolume: { name: 'myvm-boot-volume' } },
    ]);
    expect(spec.template.spec.domain.devices.disks).toEqual([
      { name: 'myvm-boot-volume', disk: { bus: 'virtio' } },
    ]);
  });
});
