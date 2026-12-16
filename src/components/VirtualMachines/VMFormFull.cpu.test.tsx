import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

const vm = (): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name: 'vm-a', namespace: 'tenant-a', uid: 'uid-vm-a', resourceVersion: '1' },
  spec: {
    runStrategy: 'Halted',
    template: {
      spec: {
        domain: {
          cpu: { cores: 4, model: 'host-passthrough', dedicatedCpuPlacement: true },
          memory: { guest: '4Gi' },
          firmware: { uuid: 'u-1', serial: 's-1' },
          devices: {},
        },
      },
    },
  },
});

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull CPU', { timeout: 15000 }, () => {
  it('changing vCPUs keeps the CPU model and dedicated CPU placement', () => {
    const latest = { current: vm() };
    function Harness() {
      const [resource, setResource] = useState(vm());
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
    fireEvent.change(screen.getByLabelText('vCPU'), { target: { value: '8' } });
    expect(latest.current.spec.template.spec.domain.cpu).toEqual({
      cores: 8,
      model: 'host-passthrough',
      dedicatedCpuPlacement: true,
    });
    expect(latest.current.spec.template.spec.domain.firmware).toEqual({
      uuid: 'u-1',
      serial: 's-1',
    });
  });

  it('simple mode shows the total vCPUs and setting it removes sockets and threads', () => {
    const start = vm();
    start.spec.template.spec.domain.cpu = { sockets: 4, threads: 2, model: 'host-model' };
    const latest = { current: start };
    function Harness() {
      const [resource, setResource] = useState(start);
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
    fireEvent.click(screen.getByText('« Simple mode'));
    expect(screen.getByLabelText('vCPU')).toHaveValue(8);
    fireEvent.change(screen.getByLabelText('vCPU'), { target: { value: '4' } });
    expect(latest.current.spec.template.spec.domain.cpu).toEqual({ cores: 4, model: 'host-model' });
  });

  it('shows UEFI with Secure Boot for EFI without secureBoot: false (the KubeVirt default)', () => {
    const start = vm();
    start.spec.template.spec.domain.firmware = { uuid: 'u-1', bootloader: { efi: {} } };
    const latest = { current: start };
    function Harness() {
      const [resource, setResource] = useState(start);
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
    expect(screen.getByText('UEFI with Secure Boot')).toBeInTheDocument();
    // SMM is not set: shown as off, with a warning, and it can be turned on
    const smm = screen.getByLabelText('System Management Mode (SMM)');
    expect(smm).not.toBeChecked();
    expect(smm).not.toBeDisabled();
    expect(screen.getByText(/Secure Boot is on but SMM is not/)).toBeInTheDocument();
  });

  it('reads smm: {} as SMM on', () => {
    const start = vm();
    start.spec.template.spec.domain.features = { smm: {} };
    render(<VMFormFull resource={start} onChange={() => {}} editMode />);
    expect(screen.getByLabelText('System Management Mode (SMM)')).toBeChecked();
  });

  it('choosing UEFI with Secure Boot also enables SMM and keeps other features', () => {
    const start = vm();
    start.spec.template.spec.domain.features = { acpi: {} };
    const latest = { current: start };
    function Harness() {
      const [resource, setResource] = useState(start);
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
    const select = screen
      .getAllByText('BIOS Legacy')
      .map(e => e.closest('[role="combobox"], [role="button"]'))
      .find(Boolean) as HTMLElement;
    fireEvent.mouseDown(select);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('UEFI with Secure Boot'));
    const domain = latest.current.spec.template.spec.domain;
    expect(domain.features).toEqual({ acpi: {}, smm: { enabled: true } });
    expect(domain.firmware).toEqual({
      uuid: 'u-1',
      serial: 's-1',
      bootloader: { efi: { secureBoot: true } },
    });
  });
});
