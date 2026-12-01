import '@testing-library/jest-dom/vitest';
import { render, waitFor } from '@testing-library/react';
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
let hotplug = true;
vi.mock('../../utils/featureGates', () => ({ isFeatureGateEnabled: () => hotplug }));
vi.mock('./PodExecTerminal', () => ({ default: () => null }));
vi.mock('../VirtualMachines/VirtualMachine', () => ({ default: class {} }));

import MemoryDumpTab from './MemoryDumpTab';

const NS = 'tenant-a';
const VM = 'vm-a';
const PVC = `${VM}-memdump-abc`;

function defaultHandler(url: string): any {
  if (url.endsWith(`/virtualmachines/${VM}`)) {
    return { status: { memoryDumpRequest: { claimName: PVC, phase: 'Completed' } } };
  }
  if (url.endsWith('/persistentvolumeclaims')) {
    return {
      items: [
        {
          metadata: { name: PVC, creationTimestamp: '2026-01-01T00:00:00Z' },
          spec: { resources: { requests: { storage: '2Gi' } } },
          status: { phase: 'Bound' },
        },
      ],
    };
  }
  if (url.includes('storageclasses')) return { items: [] };
  throw Object.assign(new Error('404 not found'), { status: 404 });
}

const vmiData = { status: { phase: 'Running' } };
const tab = () => (
  <SnackbarProvider>
    <MemoryDumpTab vmName={VM} namespace={NS} vmiData={vmiData} />
  </SnackbarProvider>
);
const calls = (pred: (url: string, opts?: any) => boolean) =>
  request.mock.calls.filter(([u, o]) => pred(u, o)).length;

beforeEach(() => {
  request.mockClear();
  handler = defaultHandler;
  hotplug = true;
});

describe('MemoryDumpTab', () => {
  it('loads the VM and PVC list once, not in a loop, for a VM with a past dump', async () => {
    render(tab());
    await waitFor(() => expect(calls(u => u.endsWith('/persistentvolumeclaims'))).toBe(1));
    await new Promise(r => setTimeout(r, 300));
    expect(calls(u => u.endsWith(`/virtualmachines/${VM}`))).toBe(1);
    expect(calls(u => u.endsWith('/persistentvolumeclaims'))).toBe(1);
  });

  it('keeps a stable hook order when the HotplugVolumes gate changes', async () => {
    hotplug = false;
    const { rerender, getByText } = render(tab());
    expect(getByText(/HotplugVolumes/)).toBeInTheDocument();
    hotplug = true;
    expect(() => rerender(tab())).not.toThrow();
    hotplug = false;
    expect(() => rerender(tab())).not.toThrow();
  });
});
