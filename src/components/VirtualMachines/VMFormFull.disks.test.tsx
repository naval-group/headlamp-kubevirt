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

const pgDevice = { name: 'pg-data', lun: { bus: 'scsi' }, bootOrder: 2, cache: 'none' };

/** Existing VM: a configMap volume first, an existing DataVolume as a LUN, and "bootstrap-data". */
const vmWithDisks = (): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name: 'vm-a', namespace: 'tenant-a', uid: 'uid-vm-a', resourceVersion: '1' },
  spec: {
    runStrategy: 'Halted',
    dataVolumeTemplates: [{ metadata: { name: 'vm-a-scratch' }, spec: { source: { blank: {} } } }],
    template: {
      spec: {
        domain: {
          cpu: { cores: 2 },
          memory: { guest: '2Gi' },
          devices: {
            disks: [
              { name: 'cfg', disk: { bus: 'virtio' } },
              pgDevice,
              { name: 'bootstrap-data', disk: { bus: 'virtio' } },
              { name: 'scratch', disk: { bus: 'virtio' } },
            ],
          },
        },
        volumes: [
          { name: 'cfg', configMap: { name: 'app-config' } },
          { name: 'pg-data', dataVolume: { name: 'pg-data' } },
          { name: 'bootstrap-data', persistentVolumeClaim: { claimName: 'bootstrap' } },
          { name: 'scratch', dataVolume: { name: 'vm-a-scratch' } },
        ],
      },
    },
  },
});

function renderForm(initial: Resource, editMode = true) {
  const latest = { current: initial };
  function Harness() {
    const [resource, setResource] = useState(initial);
    return (
      <VMFormFull
        resource={resource}
        onChange={r => {
          latest.current = r;
          setResource(r);
        }}
        editMode={editMode}
      />
    );
  }
  render(<Harness />);
  return latest;
}

/** The pencil/bin buttons of the disk row showing `name` (in a collapsed section). */
function rowButtons(name: string) {
  const row = screen.getByText(name).closest('tr') as HTMLElement;
  return Array.from(row.querySelectorAll('button'));
}

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull additional disks', { timeout: 15000 }, () => {
  it('lists a disk whose name contains "boot"', () => {
    renderForm(vmWithDisks());
    expect(screen.getByText('bootstrap-data')).toBeInTheDocument();
  });

  it('saving an unchanged disk keeps its DataVolume, LUN, boot order and cache', () => {
    const latest = renderForm(vmWithDisks());
    fireEvent.click(rowButtons('pg-data')[0]); // pencil
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);

    const spec = latest.current.spec.template.spec;
    expect(spec.volumes.find((v: Resource) => v.name === 'pg-data')).toEqual({
      name: 'pg-data',
      dataVolume: { name: 'pg-data' },
    });
    expect(spec.domain.devices.disks.map((d: Resource) => d.name)).toEqual([
      'cfg',
      'pg-data',
      'bootstrap-data',
      'scratch',
    ]);
    expect(spec.domain.devices.disks[1]).toEqual(pgDevice);
  });

  it('deletes the disk of the row clicked, and its DataVolumeTemplate', () => {
    const latest = renderForm(vmWithDisks());
    fireEvent.click(rowButtons('scratch')[1]); // bin
    const spec = latest.current.spec;
    expect(spec.template.spec.volumes.map((v: Resource) => v.name)).toEqual([
      'cfg',
      'pg-data',
      'bootstrap-data',
    ]);
    expect(spec.dataVolumeTemplates).toBeUndefined();
  });

  it('keeps the VM own OS disk (<vm>-root) out of the list, so it cannot be removed', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'vm-a-root',
      persistentVolumeClaim: { claimName: 'r' },
    });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'vm-a-root', disk: { bus: 'virtio' } });
    renderForm(vm);
    expect(screen.queryByText('vm-a-root')).not.toBeInTheDocument();
  });

  it('an existing DataVolume disk shows that its source and size cannot be changed', () => {
    renderForm(vmWithDisks());
    fireEvent.click(rowButtons('scratch')[0]); // pencil
    expect(screen.getByText(/DataVolume already exists/)).toBeInTheDocument();
  });

  it('changing the size of an empty disk is saved', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({ name: 'tmp', emptyDisk: { capacity: '10Gi' } });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'tmp', disk: { bus: 'virtio' } });
    const latest = renderForm(vm);
    fireEvent.click(rowButtons('tmp')[0]); // pencil
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: '50' } });
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(
      latest.current.spec.template.spec.volumes.find((v: Resource) => v.name === 'tmp')
    ).toEqual({ name: 'tmp', emptyDisk: { capacity: '50Gi' } });
  });

  it('creating a VM: editing a cloned disk keeps its clone source and volume mode', () => {
    const cloneDvt = {
      metadata: { name: 'vm-a-copy' },
      spec: {
        source: { pvc: { name: 'golden', namespace: 'images' } },
        storage: {
          resources: { requests: { storage: '20Gi' } },
          accessModes: ['ReadWriteOnce'],
          volumeMode: 'Block',
        },
      },
    };
    const vm = vmWithDisks();
    vm.spec.dataVolumeTemplates = [cloneDvt];
    vm.spec.template.spec.volumes = [{ name: 'copy', dataVolume: { name: 'vm-a-copy' } }];
    vm.spec.template.spec.domain.devices.disks = [{ name: 'copy', disk: { bus: 'virtio' } }];
    const latest = renderForm(vm, false);
    fireEvent.click(rowButtons('copy')[0]); // pencil
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(latest.current.spec.dataVolumeTemplates).toEqual([cloneDvt]);
    expect(latest.current.spec.template.spec.volumes).toEqual([
      { name: 'copy', dataVolume: { name: 'vm-a-copy' } },
    ]);
  });
});
