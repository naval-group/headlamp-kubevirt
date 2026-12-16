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
vi.mock('../../hooks/useNetworkBindingPlugins', () => ({ default: () => ['ovs'] }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Resource = Record<string, any>;

const ovsNic = (name: string, extra: Resource = {}) => ({
  name,
  binding: { name: 'ovs' },
  model: 'virtio',
  ...extra,
});

/** A network appliance VM: OVS binding plugin NICs; networks listed in a different order. */
const applianceVM = (): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name: 'vm-a', namespace: 'tenant-a', uid: 'uid-vm-a', resourceVersion: '1' },
  spec: {
    runStrategy: 'Halted',
    template: {
      spec: {
        domain: {
          cpu: { cores: 4 },
          memory: { guest: '4Gi' },
          devices: {
            interfaces: [
              ovsNic('nic0', { macAddress: '02:00:00:00:00:01', bootOrder: 2 }),
              ovsNic('nic1', { pciAddress: '0000:81:00.1' }),
              ovsNic('nic2'),
            ],
          },
        },
        networks: [
          { name: 'nic2', multus: { networkName: 'networks/net-c' } },
          { name: 'nic0', multus: { networkName: 'networks/net-a' } },
          { name: 'nic1', multus: { networkName: 'networks/net-b' } },
        ],
      },
    },
  },
});

function renderForm(initial: Resource) {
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
        editMode
      />
    );
  }
  render(<Harness />);
  return latest;
}

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull network interfaces', { timeout: 15000 }, () => {
  it('editing one NIC keeps the binding plugin and extra fields of all NICs', () => {
    const vm = applianceVM();
    const latest = renderForm(vm);

    // Rename the last NIC: the only change the user makes
    const nameBoxes = screen.getAllByDisplayValue(/^nic\d$/) as HTMLInputElement[];
    fireEvent.change(nameBoxes[2], { target: { value: 'uplink' } });

    const spec = latest.current.spec.template.spec;
    expect(spec.domain.devices.interfaces).toEqual([
      ovsNic('nic0', { macAddress: '02:00:00:00:00:01', bootOrder: 2 }),
      ovsNic('nic1', { pciAddress: '0000:81:00.1' }),
      ovsNic('uplink'),
    ]);
    // Each NIC keeps its own network (paired by name, not position)
    const nad = (n: string) =>
      spec.networks.find((x: Resource) => x.name === n)?.multus.networkName;
    expect([nad('nic0'), nad('nic1'), nad('uplink')]).toEqual([
      'networks/net-a',
      'networks/net-b',
      'networks/net-c',
    ]);
  });

  it('shows the binding plugin by name', () => {
    renderForm(applianceVM());
    expect(screen.getAllByText('ovs (binding plugin)').length).toBe(3);
  });

  it('a NIC can be switched to a binding plugin registered in KubeVirt', () => {
    const vm = applianceVM();
    vm.spec.template.spec.domain.devices.interfaces = [
      { name: 'nic0', bridge: {}, model: 'virtio' },
    ];
    vm.spec.template.spec.networks = [{ name: 'nic0', multus: { networkName: 'networks/net-a' } }];
    const latest = renderForm(vm);
    // No hint while no NIC uses a plugin
    expect(screen.queryByText(/need hugepages-backed memory/)).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByText('Bridge'));
    fireEvent.click(screen.getByRole('option', { name: 'ovs (binding plugin)' }));

    expect(latest.current.spec.template.spec.domain.devices.interfaces).toEqual([
      { name: 'nic0', model: 'virtio', binding: { name: 'ovs' } },
    ]);
    // The VM has no hugepages: the form says they are needed
    expect(screen.getByText(/need hugepages-backed memory/)).toBeInTheDocument();
  });
});
