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

const vm = (domain: Resource, name = 'mem-test'): Resource => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachine',
  metadata: { name, namespace: 'tenant-a', uid: `uid-${name}`, resourceVersion: '1' },
  spec: { runStrategy: 'Halted', template: { spec: { domain } } },
});

/**
 * Renders the form with its own state, like CreateResourceDialog; returns the latest spec.
 * With `then`, the form first gets `initial` and is then switched to `then`, as the edit dialog
 * does when it opens on another VM than the one it showed last.
 */
function renderForm(initial: Resource, then?: Resource) {
  const latest = { current: then ?? initial };
  function Harness() {
    const [resource, setResource] = useState(initial);
    React.useEffect(() => {
      if (then) setResource(then);
    }, []);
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

const memoryBox = () => screen.getByLabelText('Memory') as HTMLInputElement;

describe('VMFormFull memory box', () => {
  it('can be emptied and a new value typed (2 -> "" -> 3 gives 3, not 23)', () => {
    const latest = renderForm(vm({ devices: {}, memory: { guest: '2Gi' } }));
    expect(memoryBox().value).toBe('2');

    fireEvent.change(memoryBox(), { target: { value: '' } });
    expect(memoryBox().value).toBe('');
    fireEvent.change(memoryBox(), { target: { value: '3' } });

    expect(memoryBox().value).toBe('3');
    expect(latest.current.spec.template.spec.domain.memory.guest).toBe('3Gi');
  });

  it('shows the kept value again when left empty', () => {
    const latest = renderForm(vm({ devices: {}, memory: { guest: '2Gi' } }));
    fireEvent.change(memoryBox(), { target: { value: '' } });
    fireEvent.blur(memoryBox());

    expect(memoryBox().value).toBe('2');
    expect(latest.current.spec.template.spec.domain.memory.guest).toBe('2Gi');
  });

  it('blocks a guest above a limit that did not match the original memory (arrow keys)', () => {
    const latest = renderForm(
      vm({ devices: {}, resources: { requests: { memory: '2Gi' }, limits: { memory: '3Gi' } } })
    );
    fireEvent.change(memoryBox(), { target: { value: '3' } });
    fireEvent.change(memoryBox(), { target: { value: '4' } });

    expect(latest.current.spec.template.spec.domain.resources).toEqual({
      limits: { memory: '3Gi' },
    });
    expect(screen.getByText(/Guest memory 4Gi is above the memory limit 3Gi/)).toBeInTheDocument();
  });

  it('uses the VM being edited, not the one the dialog showed before', () => {
    const memC = vm(
      { devices: {}, resources: { requests: { memory: '2Gi' }, limits: { memory: '3Gi' } } },
      'mem-c'
    );
    const memB = vm(
      { devices: {}, resources: { requests: { memory: '2Gi' }, limits: { memory: '2Gi' } } },
      'mem-b'
    );
    const latest = renderForm(memC, memB);
    fireEvent.change(memoryBox(), { target: { value: '4' } });

    expect(latest.current.metadata.name).toBe('mem-b');
    expect(latest.current.spec.template.spec.domain.resources).toEqual({
      limits: { memory: '4Gi' },
    });
    expect(screen.queryByText(/above the memory limit/)).not.toBeInTheDocument();
  });

  it('keeps the unit while typing (1024 MiB must not turn the next digit into GiB)', () => {
    const latest = renderForm(vm({ devices: {}, memory: { guest: '1536Mi' } }));
    fireEvent.focus(memoryBox());
    for (const v of ['1', '10', '102', '1024', '10240']) {
      fireEvent.change(memoryBox(), { target: { value: v } });
    }
    expect(latest.current.spec.template.spec.domain.memory.guest).toBe('10240Mi');
    fireEvent.blur(memoryBox());
    expect(memoryBox().value).toBe('10'); // shown as 10 GiB once left
  });

  it('keeps the same memory when the unit is changed', () => {
    const latest = renderForm(vm({ devices: {}, memory: { guest: '2Gi' } }));
    pickUnit('MiB');
    expect(memoryBox().value).toBe('2048');
    expect(latest.current.spec.template.spec.domain.memory.guest).toBe('2048Mi');
  });

  it('asks for a new value when the memory cannot be shown in the new unit', () => {
    const latest = renderForm(vm({ devices: {}, memory: { guest: '4G' } }));
    pickUnit('MiB');
    expect(memoryBox().value).toBe('');
    expect(screen.getByText(/Enter the memory \(4G is kept until you do\)/)).toBeInTheDocument();
    expect(latest.current.spec.template.spec.domain.memory.guest).toBe('4G');
  });
});

/** Opens the memory unit dropdown next to the memory box and picks `label`. */
function pickUnit(label: string) {
  const row = memoryBox().closest('.MuiBox-root') as HTMLElement;
  fireEvent.mouseDown(row.querySelector('[aria-haspopup="listbox"]') as HTMLElement);
  fireEvent.click(within(screen.getByRole('listbox')).getByText(label));
}
