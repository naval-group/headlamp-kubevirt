import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Handler = (url: string, opts?: any) => any;
let handler: Handler = () => ({});
const request = vi.fn(async (url: string, opts?: any) => handler(url, opts));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: (url: string, opts?: any) => request(url, opts) },
}));
vi.mock('../VMConsole/VMConsole', () => ({ TerminalPanel: () => null }));
vi.mock('../VirtualMachineInstance/VirtualMachineInstance', () => ({
  default: class {
    constructor(public jsonData: any) {}
  },
}));
vi.mock('../VirtualMachines/VirtualMachine', () => ({ default: class {} }));

import GuestfsTab, { generateInspectorPassword, isOwnInspectorVMI } from './GuestfsTab';

const NS = 'tenant-a';
const VM = 'vm-a';
const INSPECTOR = `inspector-vm-${VM}`;
const vmItem: any = {
  jsonData: {
    metadata: { name: VM, namespace: NS },
    spec: {
      template: {
        spec: { volumes: [{ name: 'rootdisk', persistentVolumeClaim: { claimName: 'disk-a' } }] },
      },
    },
    status: { printableStatus: 'Stopped' },
  },
};

function baseHandler(url: string, opts?: any): any {
  if (url.includes('virtualmachineinstances?labelSelector')) return { items: [] };
  if (url.includes('/persistentvolumeclaims/disk-a')) {
    return { spec: { resources: { requests: { storage: '10Gi' } }, volumeMode: 'Filesystem' } };
  }
  if (url.endsWith('/virtualmachineinstances') && opts?.method === 'POST') return {};
  if (url.endsWith(`/virtualmachineinstances/${INSPECTOR}`))
    return { status: { phase: 'Pending' } };
  return {};
}

const tab = () => (
  <SnackbarProvider>
    <GuestfsTab vmName={VM} namespace={NS} vmItem={vmItem} />
  </SnackbarProvider>
);

const postedVMI = () => {
  const call = request.mock.calls.find(
    ([u, o]) => u.endsWith('/virtualmachineinstances') && o?.method === 'POST'
  );
  return call ? JSON.parse(call[1].body) : null;
};

beforeEach(() => {
  request.mockClear();
  handler = baseHandler;
});

describe('GuestfsTab inspector VMI', () => {
  it('attaches disks read-only by default and uses a random password', async () => {
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: /Inspect Disk/ }));
    await waitFor(() => expect(postedVMI()).not.toBeNull());
    const vmi = postedVMI();
    const disk = vmi.spec.domain.devices.disks.find((d: any) => d.name === 'disk-0');
    expect(disk.disk.readonly).toBe(true);
    const vol = vmi.spec.volumes.find((v: any) => v.name === 'disk-0');
    expect(vol.persistentVolumeClaim).toEqual({ claimName: 'disk-a', readOnly: true });
    const userData: string = vmi.spec.volumes.find((v: any) => v.cloudInitNoCloud).cloudInitNoCloud
      .userData;
    expect(userData).not.toContain('password: inspector');
    expect(userData).toMatch(/^password: [A-Za-z0-9]{20}$/m);
  });

  it('attaches disks writable when the user opts in', async () => {
    render(tab());
    fireEvent.click(await screen.findByText('Writable disks'));
    fireEvent.click(screen.getByRole('button', { name: /Inspect Disk/ }));
    await waitFor(() => expect(postedVMI()).not.toBeNull());
    const disk = postedVMI().spec.domain.devices.disks.find((d: any) => d.name === 'disk-0');
    expect(disk.disk.readonly).toBeUndefined();
  });

  it('does not adopt a foreign VMI with the same name on 409', async () => {
    handler = (url, opts) => {
      if (url.endsWith('/virtualmachineinstances') && opts?.method === 'POST') {
        throw Object.assign(new Error('409 already exists'), { status: 409 });
      }
      if (url.endsWith(`/virtualmachineinstances/${INSPECTOR}`)) {
        return { metadata: { name: INSPECTOR, labels: { app: 'other' } } };
      }
      return baseHandler(url, opts);
    };
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: /Inspect Disk/ }));
    expect(await screen.findByText(/not the disk inspector for vm-a/)).toBeInTheDocument();
    expect(screen.getByText(/Name conflict with another VMI/)).toBeInTheDocument();
  });
});

describe('inspector helpers', () => {
  it('generates distinct alphanumeric passwords', () => {
    const a = generateInspectorPassword();
    const b = generateInspectorPassword();
    expect(a).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(a).not.toBe(b);
  });

  it('recognises only its own inspector VMI', () => {
    const own = { metadata: { labels: { app: 'kubevirt-guestfs', 'kubevirt.io/vm': VM } } };
    expect(isOwnInspectorVMI(own, VM)).toBe(true);
    expect(isOwnInspectorVMI(own, 'vm-b')).toBe(false);
    expect(isOwnInspectorVMI({ metadata: { labels: {} } }, VM)).toBe(false);
    expect(isOwnInspectorVMI(null, VM)).toBe(false);
  });
});
