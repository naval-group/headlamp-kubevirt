import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import VMFormFull from './VMFormFull';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn().mockResolvedValue({ items: [] }) },
  K8s: { useCluster: () => 'site-a' },
}));
const dataSource = (name: string, labels: Record<string, string> = {}) => ({
  metadata: { name, namespace: 'images', labels },
  getName: () => name,
  getNamespace: () => 'images',
  getStorageClass: () => '-',
  getSize: () => '30Gi',
  getOperatingSystem: () => '',
});
vi.mock('../BootableVolumes/DataSource', () => ({
  default: {
    useList: () => ({
      items: [
        dataSource('linux-a'),
        dataSource('win-a', {
          'instancetype.kubevirt.io/default-preference': 'windows.2k25.virtio',
        }),
      ],
    }),
  },
}));
vi.mock('../InstanceTypes/VirtualMachineClusterInstanceType', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../../kubevirt/KubeVirt', () => ({
  default: {
    useList: () => ({
      items: [
        {
          spec: { configuration: { evictionStrategy: 'LiveMigrate' } },
          getDefaultArchitecture: () => 'amd64',
          getPciHostDevices: () => [],
          getMediatedDevices: () => [],
        },
      ],
    }),
  },
}));
vi.mock('../NetworkAttachmentDefinitions/NetworkAttachmentDefinition', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../../hooks/useFeatureGate', () => ({ default: () => false }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Resource = Record<string, any>;

const newVm = (): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name: 'vm-a', namespace: 'tenant-a' },
  spec: {
    runStrategy: 'Halted',
    dataVolumeTemplates: [
      {
        metadata: { name: 'vm-a-boot-volume' },
        spec: { sourceRef: { kind: 'DataSource', name: 'linux-a', namespace: 'images' } },
      },
    ],
    template: {
      spec: {
        domain: { cpu: { cores: 2 }, memory: { guest: '2Gi' }, devices: {} },
        volumes: [{ name: 'rootdisk', dataVolume: { name: 'vm-a-boot-volume' } }],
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
      />
    );
  }
  render(<Harness />);
  return latest;
}

/** Opens the MUI select showing `shown` and picks `option`. */
function pick(shown: string | RegExp, option: string | RegExp) {
  const select = screen
    .getAllByText(shown)
    .map(e => e.closest('[role="combobox"], [role="button"]'))
    .find(Boolean) as HTMLElement;
  fireEvent.mouseDown(select);
  fireEvent.click(within(screen.getByRole('listbox')).getByText(option));
}

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull eviction strategy', { timeout: 15000 }, () => {
  it('eviction strategy defaults to the cluster default and can be set', () => {
    const latest = renderForm(newVm());
    expect(screen.getAllByText('Cluster default (LiveMigrate)').length).toBeGreaterThan(0);
    expect(latest.current.spec.template.spec.evictionStrategy).toBeUndefined();
    pick('Cluster default (LiveMigrate)', 'LiveMigrateIfPossible');
    expect(latest.current.spec.template.spec.evictionStrategy).toBe('LiveMigrateIfPossible');
    pick('LiveMigrateIfPossible', 'Cluster default (LiveMigrate)');
    expect(latest.current.spec.template.spec.evictionStrategy).toBeUndefined();
  });
});
