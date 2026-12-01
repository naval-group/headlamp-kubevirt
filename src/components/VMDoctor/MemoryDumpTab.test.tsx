import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import MemoryDumpTab, { waitForDeletion } from './MemoryDumpTab';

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

  it('removes the PVC it created when the memorydump request fails, and reports it', async () => {
    handler = (url, opts) => {
      if (url.endsWith(`/virtualmachines/${VM}`)) return { status: {} };
      if (url.endsWith('/persistentvolumeclaims')) {
        return opts?.method === 'POST' ? {} : { items: [] };
      }
      if (url.endsWith('/memorydump')) throw new Error('403 forbidden');
      if (url.includes('/persistentvolumeclaims/') && opts?.method === 'DELETE') return {};
      return defaultHandler(url);
    };
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: /New Dump/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Dump$/ }));

    await waitFor(() =>
      expect(
        calls(
          (u, o) => u.includes(`/persistentvolumeclaims/${VM}-memdump-`) && o?.method === 'DELETE'
        )
      ).toBe(1)
    );
    expect(
      await screen.findByText(/Failed to trigger memory dump.*was removed/)
    ).toBeInTheDocument();
  });

  it('detaches the active dump before deleting its pod and PVC', async () => {
    const deleted = new Set<string>();
    handler = (url, opts) => {
      if (opts?.method === 'DELETE') {
        deleted.add(url);
        return {};
      }
      if (opts?.method === 'PUT') return {};
      if (deleted.has(url)) throw Object.assign(new Error('404 not found'), { status: 404 });
      if (url.endsWith(`/pods/vol3-${PVC}`)) return { metadata: { name: `vol3-${PVC}` } };
      return defaultHandler(url);
    };
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: 'Delete dump' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.getByText(`Deleted ${PVC}`)).toBeInTheDocument(), {
      timeout: 6000,
    });
    const order = request.mock.calls
      .filter(([u, o]) => o?.method === 'DELETE' || u.endsWith('/removememorydump'))
      .map(([u]) => u.split('/').slice(-2).join('/'));
    expect(order).toEqual([
      `${VM}/removememorydump`,
      `pods/vol3-${PVC}`,
      `persistentvolumeclaims/${PVC}`,
    ]);
  }, 10000);
});

describe('waitForDeletion', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves once the resource returns 404', async () => {
    vi.useFakeTimers();
    handler = () => {
      throw Object.assign(new Error('404 not found'), { status: 404 });
    };
    const p = waitForDeletion('/api/v1/namespaces/tenant-a/pods/pod-a', 10000, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toBeUndefined();
  });

  it('rejects (not success) when the resource is still there at the timeout', async () => {
    vi.useFakeTimers();
    handler = () => ({ metadata: { name: 'pvc-a' } });
    const p = waitForDeletion(
      '/api/v1/namespaces/tenant-a/persistentvolumeclaims/pvc-a',
      5000,
      1000
    );
    const check = expect(p).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(5000);
    await check;
  });
});
