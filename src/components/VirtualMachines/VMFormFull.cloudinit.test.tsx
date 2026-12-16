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

// Renders the whole VM form, which is slow on a busy machine
describe('VMFormFull user data', { timeout: 15000 }, () => {
  it('shows cloud-config on a ConfigDrive volume as cloud-init, not Ignition', () => {
    const vm = {
      apiVersion: 'kubevirt.io/v1',
      kind: 'VirtualMachine',
      metadata: { name: 'vm-a', namespace: 'tenant-a' },
      spec: {
        template: {
          spec: {
            domain: { devices: { disks: [{ name: 'cd', disk: { bus: 'virtio' } }] } },
            volumes: [
              { name: 'cd', cloudInitConfigDrive: { userData: '#cloud-config\nhostname: vm-a\n' } },
            ],
          },
        },
      },
    };
    render(<VMFormFull resource={vm} onChange={() => {}} editMode />);
    expect(screen.getByDisplayValue(/hostname: vm-a/)).toBeInTheDocument();
    const checked = document.querySelector(
      'input[type="radio"][value="cloudInit"]'
    ) as HTMLInputElement;
    expect(checked.checked).toBe(true);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vmWithConfigDrive = (source: Record<string, any>) => ({
    apiVersion: 'kubevirt.io/v1',
    kind: 'VirtualMachine',
    metadata: { name: 'vm-a', namespace: 'tenant-a' },
    spec: {
      template: {
        spec: {
          domain: { devices: { disks: [{ name: 'cd', disk: { bus: 'virtio' } }] } },
          volumes: [{ name: 'cd', cloudInitConfigDrive: source }],
        },
      },
    },
  });

  function Harness({ initial }: { initial: ReturnType<typeof vmWithConfigDrive> }) {
    const [resource, setResource] = useState(initial);
    return <VMFormFull resource={resource} onChange={setResource} editMode />;
  }

  const modeChecked = (mode: string) =>
    (document.querySelector(`input[type="radio"][value="${mode}"]`) as HTMLInputElement).checked;

  it('stays in Ignition mode when the Ignition text is cleared', () => {
    render(
      <Harness initial={vmWithConfigDrive({ userData: '{"ignition":{"version":"3.3.0"}}' })} />
    );
    expect(modeChecked('ignition')).toBe(true);
    fireEvent.change(screen.getByDisplayValue('{"ignition":{"version":"3.3.0"}}'), {
      target: { value: '' },
    });
    expect(modeChecked('ignition')).toBe(true);
    expect(screen.getByText('Ignition Config')).toBeInTheDocument();
  });

  it('stays in Cloud-Init mode when ConfigDrive user data moves to Base64', () => {
    render(<Harness initial={vmWithConfigDrive({ userData: '#cloud-config\n' })} />);
    expect(modeChecked('cloudInit')).toBe(true);
    fireEvent.click(document.querySelectorAll('input[type="radio"][value="base64"]')[0]);
    fireEvent.change(screen.getByPlaceholderText('Base64-encoded user data'), {
      target: { value: 'I2Nsb3VkLWNvbmZpZwo=' },
    });
    expect(modeChecked('cloudInit')).toBe(true);
  });

  it('names the user-data volume in the disk table', () => {
    render(<Harness initial={vmWithConfigDrive({ userData: '#cloud-config\n' })} />);
    expect(screen.getAllByText('cd').some(e => e.closest('tr'))).toBe(true);
    expect(screen.queryByText('cloudinitdisk')).not.toBeInTheDocument();
  });

  it('reads the mode again when another copy of the VM is loaded', () => {
    const ign = vmWithConfigDrive({ userData: '{"ignition":{"version":"3.3.0"}}' });
    const { rerender } = render(<VMFormFull resource={ign} onChange={() => {}} editMode />);
    expect(modeChecked('ignition')).toBe(true);
    const reloaded = vmWithConfigDrive({ userData: '#cloud-config\n' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (reloaded.metadata as any).resourceVersion = '2';
    rerender(<VMFormFull resource={reloaded} onChange={() => {}} editMode />);
    expect(modeChecked('cloudInit')).toBe(true);
  });

  it('reads the mode again when a template is loaded into the form (no resourceVersion)', () => {
    const { rerender } = render(
      <VMFormFull
        resource={vmWithConfigDrive({ userData: '#cloud-config\n' })}
        onChange={() => {}}
      />
    );
    expect(modeChecked('cloudInit')).toBe(true);
    const template = vmWithConfigDrive({ userData: '{"ignition":{"version":"3.3.0"}}' });
    rerender(<VMFormFull resource={template} onChange={() => {}} />);
    expect(modeChecked('ignition')).toBe(true);
  });

  it('switching the mode of a ConfigDrive keeps its data (e.g. a Secret)', () => {
    const latest: { current: Record<string, unknown> | null } = { current: null };
    function Tracked() {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [resource, setResource] = useState<any>(
        vmWithConfigDrive({ secretRef: { name: 'win-unattend' } })
      );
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
    render(<Tracked />);
    // User data in a Secret is read as cloud-init
    expect(modeChecked('cloudInit')).toBe(true);
    fireEvent.click(document.querySelector('input[type="radio"][value="ignition"]') as Element);
    expect(modeChecked('ignition')).toBe(true);
    // No change was written: the volume still uses the Secret
    expect(latest.current).toBeNull();
  });

  it('switching an inline Ignition ConfigDrive back to Cloud-Init writes cloud-init data', () => {
    const latest: { current: Record<string, any> | null } = { current: null }; // eslint-disable-line @typescript-eslint/no-explicit-any
    function Tracked() {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [resource, setResource] = useState<any>(
        vmWithConfigDrive({ userData: '{"ignition":{"version":"3.3.0"}}' })
      );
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
    render(<Tracked />);
    fireEvent.click(document.querySelector('input[type="radio"][value="cloudInit"]') as Element);
    expect(latest.current?.spec.template.spec.volumes).toEqual([
      { name: 'cd', cloudInitNoCloud: { userData: '#cloud-config\n' } },
    ]);
  });

  it('shows the Secret choice for user data in a Secret after a template is loaded', () => {
    const { rerender } = render(
      <VMFormFull
        resource={vmWithConfigDrive({ userData: '#cloud-config\n' })}
        onChange={() => {}}
      />
    );
    const template = vmWithConfigDrive({
      secretRef: { name: 'ud' },
      networkDataSecretRef: { name: 'nd' },
    });
    rerender(<VMFormFull resource={template} onChange={() => {}} />);
    const secret = document.querySelectorAll(
      'input[type="radio"][value="secret"]'
    )[0] as HTMLInputElement;
    expect(secret.checked).toBe(true);
  });

  it('choosing Cloud-Init on a VM without user data adds the volume and its disk', () => {
    const latest: { current: Record<string, any> | null } = { current: null }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const vm = vmWithConfigDrive({});
    vm.spec.template.spec.volumes = [];
    vm.spec.template.spec.domain.devices.disks = [];
    function Tracked() {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [resource, setResource] = useState<any>(vm);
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
    render(<Tracked />);
    // A VM without user data opens in None mode: the user picks Cloud-Init first
    fireEvent.click(
      document.querySelector('input[type="radio"][value="cloudInit"]') as HTMLElement
    );
    fireEvent.change(screen.getAllByPlaceholderText(/cloud-config/i)[0], {
      target: { value: '#cloud-config\nhostname: a\n' },
    });
    const spec = latest.current?.spec.template.spec;
    expect(spec.volumes).toEqual([
      { name: 'cloudinitdisk', cloudInitNoCloud: { userData: '#cloud-config\nhostname: a\n' } },
    ]);
    expect(spec.domain.devices.disks).toEqual([{ name: 'cloudinitdisk', disk: { bus: 'virtio' } }]);
  });

  it('opens a VM without user data in None mode, without a user-data disk row', () => {
    const vm = vmWithConfigDrive({});
    vm.spec.template.spec.volumes = [];
    vm.spec.template.spec.domain.devices.disks = [];
    render(<VMFormFull resource={vm} onChange={() => {}} editMode />);
    expect(modeChecked('none')).toBe(true);
    expect(screen.queryByText('cloudinitdisk')).not.toBeInTheDocument();
    expect(screen.queryAllByPlaceholderText(/cloud-config/i)).toHaveLength(0);
  });

  it('choosing None removes the user-data volume and its disk, and keeps other disks', () => {
    const latest: { current: Record<string, any> | null } = { current: null }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const vm = vmWithConfigDrive({ userData: '#cloud-config\n' });
    vm.spec.template.spec.volumes = [
      { name: 'root', dataVolume: { name: 'vm-a-root' } } as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      { name: 'cd', cloudInitNoCloud: { userData: '#cloud-config\n' } } as any, // eslint-disable-line @typescript-eslint/no-explicit-any
    ];
    vm.spec.template.spec.domain.devices.disks = [
      { name: 'root', disk: { bus: 'virtio' } },
      { name: 'cd', disk: { bus: 'virtio' } },
    ];
    function Tracked() {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [resource, setResource] = useState<any>(vm);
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
    render(<Tracked />);
    expect(modeChecked('cloudInit')).toBe(true);
    fireEvent.click(document.querySelector('input[type="radio"][value="none"]') as HTMLElement);
    const spec = latest.current?.spec.template.spec;
    expect(spec.volumes).toEqual([{ name: 'root', dataVolume: { name: 'vm-a-root' } }]);
    expect(spec.domain.devices.disks).toEqual([{ name: 'root', disk: { bus: 'virtio' } }]);
    expect(modeChecked('none')).toBe(true);

    // Choosing Cloud-Init again adds a fresh volume and disk
    fireEvent.click(
      document.querySelector('input[type="radio"][value="cloudInit"]') as HTMLElement
    );
    const again = latest.current?.spec.template.spec;
    expect(again.volumes.some((v: any) => v.cloudInitNoCloud)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(modeChecked('cloudInit')).toBe(true);
  });
});
