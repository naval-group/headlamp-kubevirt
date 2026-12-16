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

/** A "Launch more like this" copy of VM web1: boot disk and one data disk. */
const copy = (): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name: 'web1-copy', namespace: 'tenant-a' },
  spec: {
    runStrategy: 'Halted',
    dataVolumeTemplates: [
      {
        metadata: { name: 'web1-copy-boot-volume' },
        spec: { sourceRef: { kind: 'DataSource', name: 'fedora' } },
      },
      { metadata: { name: 'web1-copy-disk-1' }, spec: { source: { blank: {} } } },
    ],
    template: {
      spec: {
        domain: {
          cpu: { cores: 1 },
          devices: {
            disks: [
              { name: 'web1-copy-boot-volume', disk: { bus: 'virtio' } },
              { name: 'disk-1', disk: { bus: 'virtio' } },
            ],
          },
        },
        volumes: [
          { name: 'web1-copy-boot-volume', dataVolume: { name: 'web1-copy-boot-volume' } },
          { name: 'disk-1', dataVolume: { name: 'web1-copy-disk-1' } },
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
      />
    );
  }
  render(<Harness />);
  return latest;
}

const dvtNames = (r: Resource) =>
  r.spec.dataVolumeTemplates.map((d: Resource) => d.metadata.name).sort();

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull: launching a copy', { timeout: 15000 }, () => {
  it('renaming the copy renames its data disks DataVolumes too', () => {
    const latest = renderForm(copy());
    fireEvent.change(screen.getAllByLabelText(/^Name/)[0], { target: { value: 'web2' } });
    expect(dvtNames(latest.current)).toEqual(['web2-boot-volume', 'web2-disk-1']);
    expect(latest.current.spec.template.spec.volumes).toContainEqual({
      name: 'disk-1',
      dataVolume: { name: 'web2-disk-1' },
    });
  });

  it('clearing the name and typing a new one still renames them', () => {
    const latest = renderForm(copy());
    const field = () => screen.getAllByLabelText(/^Name/)[0];
    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.change(field(), { target: { value: 'w' } });
    fireEvent.change(field(), { target: { value: 'web3' } });
    expect(dvtNames(latest.current)).toContain('web3-disk-1');
  });
});
