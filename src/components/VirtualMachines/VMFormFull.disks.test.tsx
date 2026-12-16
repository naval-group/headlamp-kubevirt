import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import VMFormFull from './VMFormFull';

const listingFails = vi.hoisted(() => ({ value: false }));

/** Let the form's list requests answer. */
const listsLoaded = () => act(() => new Promise(r => setTimeout(r, 0)));

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  // The namespace has the DataVolume of the VM's "scratch" disk
  ApiProxy: {
    request: vi.fn((url: string, opts?: { method?: string }) => {
      if (listingFails.value && url.includes('/datavolumes')) {
        return Promise.reject(new Error('forbidden'));
      }
      // PVC "r" (the OS disk in some tests): 30Gi on an expandable storage class
      if (url.endsWith('/persistentvolumeclaims/r')) {
        return Promise.resolve(
          opts?.method === 'PATCH'
            ? {}
            : {
                metadata: { name: 'r' },
                spec: { storageClassName: 'fast', resources: { requests: { storage: '30Gi' } } },
                status: { capacity: { storage: '30Gi' } },
              }
        );
      }
      if (url.endsWith('/storageclasses/fast')) {
        return Promise.resolve({ metadata: { name: 'fast' }, allowVolumeExpansion: true });
      }
      return Promise.resolve({
        // vm-a-disk-3 was left in the namespace by a removed disk
        items: url.includes('/datavolumes')
          ? [{ metadata: { name: 'vm-a-scratch' } }, { metadata: { name: 'vm-a-disk-3' } }]
          : url.includes('/persistentvolumeclaims')
          ? [
              { metadata: { name: 'r' }, status: { capacity: { storage: '30Gi' } } },
              // CDI adds filesystem overhead: a 1Gi request on NFS gets 1280Mi
              { metadata: { name: 'bootstrap' }, status: { capacity: { storage: '1280Mi' } } },
            ]
          : [],
      });
    }),
  },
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

  /** vm-a with its OS disk "vm-a-root" (PVC "r", boot order 1). */
  const vmWithOsDisk = () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'vm-a-root',
      persistentVolumeClaim: { claimName: 'r' },
    });
    vm.spec.template.spec.domain.devices.disks.push({
      name: 'vm-a-root',
      disk: { bus: 'virtio' },
      bootOrder: 1,
    });
    return vm;
  };

  it('editing a VM lists the OS disk, marked, and it cannot be removed', async () => {
    renderForm(vmWithOsDisk());
    await listsLoaded();
    const row = screen.getByText('vm-a-root').closest('tr') as HTMLElement;
    expect(within(row).getByText('OS disk')).toBeInTheDocument();
    expect(within(row).getByLabelText('Remove disk')).toBeDisabled();
    // its real size, from the PVC
    expect(within(row).getByText('30Gi')).toBeInTheDocument();
  });

  it('creating a VM keeps an OS-disk-named volume out of the list (it is the boot section)', () => {
    renderForm(vmWithOsDisk(), false);
    expect(screen.queryByText('vm-a-root')).not.toBeInTheDocument();
  });

  it('the OS disk bus can be changed, with a warning; nothing else changes', async () => {
    const vm = vmWithOsDisk();
    const latest = renderForm(vm);
    await listsLoaded();
    fireEvent.click(rowButtons('vm-a-root')[0]); // pencil
    expect(screen.getByText(/This is the OS disk/)).toBeInTheDocument();
    const editCard = screen.getByText('Edit Disk').closest('.MuiCard-root') as HTMLElement;
    fireEvent.mouseDown(within(editCard).getByText('VirtIO'));
    fireEvent.click(await screen.findByRole('option', { name: 'SCSI' }));
    expect(screen.getByText(/the VM will not boot/)).toBeInTheDocument();
    fireEvent.click(within(editCard).getByText('Save').closest('button') as HTMLElement);
    const spec = latest.current.spec.template.spec;
    expect(spec.domain.devices.disks.find((d: Resource) => d.name === 'vm-a-root')).toEqual({
      name: 'vm-a-root',
      disk: { bus: 'scsi' },
      bootOrder: 1,
    });
    expect(spec.volumes).toEqual(vm.spec.template.spec.volumes);
  });

  it('Expand grows the PVC of an existing disk, larger sizes only', async () => {
    const request = vi.mocked(ApiProxy.request);
    const latest = renderForm(vmWithOsDisk());
    const before = latest.current;
    await listsLoaded();
    const osRow = screen.getByText('vm-a-root').closest('tr') as HTMLElement;
    fireEvent.click(within(osRow).getByLabelText('Expand disk'));
    const size = await screen.findByLabelText('New size');
    await screen.findByText(/requested/);
    fireEvent.change(size, { target: { value: '20Gi' } });
    expect(screen.getByText(/disks can only grow/)).toBeInTheDocument();
    fireEvent.change(size, { target: { value: '40Gi' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const patch = request.mock.calls.find(
      ([url, o]: any[]) =>
        String(url).endsWith('/persistentvolumeclaims/r') && o?.method === 'PATCH'
    ) as any[] | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(patch?.[0]).toBe('/api/v1/namespaces/tenant-a/persistentvolumeclaims/r');
    expect(JSON.parse(patch?.[1].body)).toEqual({
      spec: { resources: { requests: { storage: '40Gi' } } },
    });
    // The VM itself is not changed
    expect(latest.current).toBe(before);
    expect(screen.getByText('40Gi')).toBeInTheDocument();
  });

  it('a disk whose DataVolume exists shows that its source and size cannot be changed', async () => {
    renderForm(vmWithDisks());
    await screen.findByText('vm-a-scratch', {}, { timeout: 5000 }).catch(() => undefined);
    fireEvent.click(rowButtons('scratch')[0]); // pencil
    expect(await screen.findByText(/DataVolume already exists/)).toBeInTheDocument();
  });

  it('a disk whose DataVolume does not exist yet is not locked', async () => {
    const vm = vmWithDisks();
    vm.spec.dataVolumeTemplates[0].metadata.name = 'vm-a-new';
    vm.spec.template.spec.volumes[3].dataVolume.name = 'vm-a-new';
    renderForm(vm);
    await listsLoaded();
    fireEvent.click(rowButtons('scratch')[0]); // pencil
    expect(screen.queryByText(/DataVolume already exists/)).not.toBeInTheDocument();
  });

  it('saving a LUN (or CD-ROM) without a bus does not set one', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'iso',
      persistentVolumeClaim: { claimName: 'iso' },
    });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'iso', lun: {} }); // CD-ROMs may be in their own section
    const latest = renderForm(vm);
    fireEvent.click(rowButtons('iso')[0]); // pencil
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(
      latest.current.spec.template.spec.domain.devices.disks.find((d: Resource) => d.name === 'iso')
    ).toEqual({ name: 'iso', lun: {} });
  });

  it('remove buttons are disabled while a disk is being edited', () => {
    renderForm(vmWithDisks());
    fireEvent.click(rowButtons('scratch')[0]); // pencil
    expect(rowButtons('bootstrap-data')[1]).toBeDisabled();
  });

  it('switching an edited disk to a DataVolume import starts with an HTTP URL field', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({ name: 'tmp', emptyDisk: { capacity: '10Gi' } });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'tmp', disk: { bus: 'virtio' } });
    renderForm(vm);
    fireEvent.click(rowButtons('tmp')[0]); // pencil
    const sourceSelect = screen
      .getAllByText('Empty Disk')
      .map(e => e.closest('[role="combobox"], [role="button"]'))
      .find(Boolean) as HTMLElement;
    fireEvent.mouseDown(sourceSelect);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('DataVolume (Import New)'));
    expect(screen.getByPlaceholderText('https://example.com/disk-image.iso')).toBeInTheDocument();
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

  it('a container disk shows no size, not the 10Gi default', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'tools',
      containerDisk: { image: 'registry.example/tools:1' },
    });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'tools', disk: { bus: 'virtio' } });
    renderForm(vm);
    const sizeCell = (name: string) =>
      (screen.getByText(name).closest('tr') as HTMLElement).querySelectorAll('td')[2];
    expect(sizeCell('tools')).toHaveTextContent(/^-$/);
  });

  it('a PVC size is shown in Gi like on the VM page (1280Mi -> 1.25Gi)', async () => {
    renderForm(vmWithDisks());
    await listsLoaded();
    const row = screen.getByText('bootstrap-data').closest('tr') as HTMLElement;
    expect(within(row).getByText('1.25Gi')).toBeInTheDocument();
  });

  it('a container disk switched to an empty disk gets the 10Gi default', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'tools',
      containerDisk: { image: 'registry.example/tools:1' },
    });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'tools', disk: { bus: 'virtio' } });
    const latest = renderForm(vm);
    fireEvent.click(rowButtons('tools')[0]); // pencil
    const sourceSelect = screen
      .getAllByText('Container Disk')
      .map(e => e.closest('[role="combobox"], [role="button"]'))
      .find(Boolean) as HTMLElement;
    fireEvent.mouseDown(sourceSelect);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Empty Disk'));
    expect(screen.getByDisplayValue('10')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(
      latest.current.spec.template.spec.volumes.find((v: Resource) => v.name === 'tools')
    ).toEqual({ name: 'tools', emptyDisk: { capacity: '10Gi' } });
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

  it('locks templated disks when the DataVolumes cannot be listed', async () => {
    listingFails.value = true;
    try {
      const vm = vmWithDisks();
      vm.spec.dataVolumeTemplates[0].metadata.name = 'vm-a-new';
      vm.spec.template.spec.volumes[3].dataVolume.name = 'vm-a-new';
      renderForm(vm);
      await listsLoaded();
      fireEvent.click(rowButtons('scratch')[0]); // pencil
      expect(screen.getByText(/Could not check/)).toBeInTheDocument();
    } finally {
      listingFails.value = false;
    }
  });

  it('a new disk gets an unused name', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({ name: 'disk-5', emptyDisk: { capacity: '1Gi' } });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'disk-5', disk: { bus: 'virtio' } });
    renderForm(vm);
    // 4 listed disks + 1: disk-5 is taken, so disk-6
    fireEvent.click(screen.getByText('Add Disk').closest('button') as HTMLElement);
    expect(screen.getByDisplayValue('disk-6')).toBeInTheDocument();
  });

  it('a new blank DataVolume disk leaves access and volume mode to the StorageProfile', () => {
    // A hard-coded Block volume cannot be provisioned on an NFS storage class
    const latest = renderForm(vmWithDisks(), false);
    fireEvent.click(screen.getByText('Add Disk').closest('button') as HTMLElement);
    const sourceSelect = screen
      .getAllByText('Empty Disk')
      .map(e => e.closest('[role="combobox"], [role="button"]'))
      .find(Boolean) as HTMLElement;
    fireEvent.mouseDown(sourceSelect);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('DataVolume (Blank)'));
    expect(screen.getAllByText('Storage class default')).toHaveLength(2);
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);

    const dvt = latest.current.spec.dataVolumeTemplates.find(
      (t: Resource) => t.spec?.source?.blank && t.metadata.name !== 'vm-a-scratch'
    );
    expect(dvt.spec.storage.volumeMode).toBeUndefined();
    expect(dvt.spec.storage.accessModes).toBeUndefined();
  });

  it('a new disk does not get a name whose DataVolume is used by a renamed disk', () => {
    const vm = vmWithDisks();
    // "logs" was renamed from disk-5 and still uses the DataVolume vm-a-disk-5
    vm.spec.dataVolumeTemplates.push({
      metadata: { name: 'vm-a-disk-5' },
      spec: { source: { blank: {} } },
    });
    vm.spec.template.spec.volumes.push({ name: 'logs', dataVolume: { name: 'vm-a-disk-5' } });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'logs', disk: { bus: 'virtio' } });
    renderForm(vm, false);
    fireEvent.click(screen.getByText('Add Disk').closest('button') as HTMLElement);
    expect(screen.getByDisplayValue('disk-6')).toBeInTheDocument();
  });

  it('a filesystem (virtiofs) volume stays a filesystem when edited', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'shared',
      persistentVolumeClaim: { claimName: 's' },
    });
    vm.spec.template.spec.domain.devices.filesystems = [{ name: 'shared', virtiofs: {} }];
    const latest = renderForm(vm);
    fireEvent.click(rowButtons('shared')[0]); // pencil
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    const devices = latest.current.spec.template.spec.domain.devices;
    expect(devices.filesystems).toEqual([{ name: 'shared', virtiofs: {} }]);
    expect(devices.disks.map((d: Resource) => d.name)).not.toContain('shared');
  });

  it('a disk cloned from a DataSource is listed but its source is locked', () => {
    const vm = vmWithDisks();
    vm.spec.dataVolumeTemplates.push({
      metadata: { name: 'vm-a-boot-volume' },
      spec: { sourceRef: { kind: 'DataSource', name: 'fedora' } },
    });
    vm.spec.dataVolumeTemplates.push({
      metadata: { name: 'vm-a-drivers' },
      spec: { sourceRef: { kind: 'DataSource', name: 'virtio-win' } },
    });
    vm.spec.template.spec.volumes.push({ name: 'drivers', dataVolume: { name: 'vm-a-drivers' } });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'drivers', disk: { bus: 'sata' } });
    renderForm(vm, false);
    fireEvent.click(rowButtons('drivers')[0]); // pencil
    expect(screen.getByText(/cannot edit this disk's DataVolume source/)).toBeInTheDocument();
  });

  it('changing the storage volume mode keeps the disk serial', () => {
    const vm = vmWithDisks();
    vm.spec.dataVolumeTemplates = [
      {
        metadata: { name: 'vm-a-data' },
        spec: { source: { blank: {} }, storage: { volumeMode: 'Block' } },
      },
    ];
    vm.spec.template.spec.volumes = [{ name: 'data', dataVolume: { name: 'vm-a-data' } }];
    vm.spec.template.spec.domain.devices.disks = [
      { name: 'data', disk: { bus: 'virtio' }, serial: 'DATA01' },
    ];
    const latest = renderForm(vm, false);
    fireEvent.click(rowButtons('data')[0]); // pencil
    const modeSelect = screen
      .getAllByText('Block')
      .map(e => e.closest('[role="combobox"], [role="button"]'))
      .find(Boolean) as HTMLElement;
    fireEvent.mouseDown(modeSelect);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Filesystem'));
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(latest.current.spec.template.spec.domain.devices.disks[0].serial).toBe('DATA01');
    expect(latest.current.spec.dataVolumeTemplates[0].spec.storage.volumeMode).toBe('Filesystem');
  });

  it('a filesystem whose source changes to an empty disk becomes a disk', () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({
      name: 'shared',
      persistentVolumeClaim: { claimName: 's' },
    });
    vm.spec.template.spec.domain.devices.filesystems = [{ name: 'shared', virtiofs: {} }];
    const latest = renderForm(vm);
    fireEvent.click(rowButtons('shared')[0]); // pencil
    const sourceSelect = screen
      .getAllByText(/^PVC/)
      .map(e => e.closest('[role="combobox"], [role="button"]'))
      .find(Boolean) as HTMLElement;
    fireEvent.mouseDown(sourceSelect);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Empty Disk'));
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    const devices = latest.current.spec.template.spec.domain.devices;
    expect(devices.filesystems).toBeUndefined();
    expect(devices.disks.map((d: Resource) => d.name)).toContain('shared');
  });

  it('creating a VM, refuses a disk name reserved for the OS disk', () => {
    const latest = renderForm(vmWithDisks(), false);
    const before = latest.current;
    fireEvent.click(screen.getByText('Add Disk').closest('button') as HTMLElement);
    fireEvent.change(screen.getByDisplayValue(/^disk-/), { target: { value: 'boot' } });
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(latest.current).toBe(before);
  });

  it('a new disk does not get the name of a DataVolume left in the namespace', async () => {
    const vm = vmWithDisks();
    vm.spec.dataVolumeTemplates = [];
    vm.spec.template.spec.volumes = vm.spec.template.spec.volumes.filter(
      (v: Resource) => v.name !== 'scratch'
    );
    vm.spec.template.spec.domain.devices.disks = vm.spec.template.spec.domain.devices.disks.filter(
      (d: Resource) => d.name !== 'scratch'
    );
    renderForm(vm);
    await listsLoaded();
    // 2 listed disks + 1 = disk-3, whose DataVolume vm-a-disk-3 is still in the namespace
    fireEvent.click(screen.getByText('Add Disk').closest('button') as HTMLElement);
    expect(screen.getByDisplayValue('disk-4')).toBeInTheDocument();
  });

  it('renaming a disk is not blocked by an unrelated DataVolume in the namespace', async () => {
    const vm = vmWithDisks();
    vm.spec.template.spec.volumes.push({ name: 'tmp', emptyDisk: { capacity: '1Gi' } });
    vm.spec.template.spec.domain.devices.disks.push({ name: 'tmp', disk: { bus: 'virtio' } });
    // vm-a-scratch exists in the namespace; renaming the empty disk "tmp" to "scratch2" is fine,
    // and so is "scratch" for a disk that keeps its source (no new DataVolume)
    vm.spec.dataVolumeTemplates = [];
    vm.spec.template.spec.volumes = vm.spec.template.spec.volumes.filter(
      (v: Resource) => v.name !== 'scratch'
    );
    vm.spec.template.spec.domain.devices.disks = vm.spec.template.spec.domain.devices.disks.filter(
      (d: Resource) => d.name !== 'scratch'
    );
    const latest = renderForm(vm);
    await listsLoaded();
    fireEvent.click(rowButtons('tmp')[0]); // pencil
    fireEvent.change(screen.getByDisplayValue('tmp'), { target: { value: 'scratch' } });
    fireEvent.click(screen.getByText('Save').closest('button') as HTMLElement);
    expect(latest.current.spec.template.spec.volumes.map((v: Resource) => v.name)).toContain(
      'scratch'
    );
  });
});
