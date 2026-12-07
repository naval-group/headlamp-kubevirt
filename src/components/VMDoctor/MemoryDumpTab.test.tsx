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
vi.mock('../../utils/featureGates', () => ({
  memoryDumpGates: () => ({ enabled: hotplug, gates: ['UtilityVolumes'] }),
}));
vi.mock('./PodExecTerminal', () => ({ default: () => null }));
vi.mock('../VirtualMachines/VirtualMachine', () => ({ default: class {} }));

import { defaultForensicSettings } from '../../utils/pluginSettings';
import MemoryDumpTab, {
  analysisKernel,
  buildAnalysisPod,
  fetchLiveKernel,
  fsOverheadFor,
  hugepagesPageSize,
  isfPullError,
  isOwnAnalysisPod,
  previousDumpAction,
  suggestPVCSize,
  VOL_QEMU_BOOTSTRAP,
  VOL_QEMU_LAYER,
  volQemuState,
  waitForDeletion,
} from './MemoryDumpTab';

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
const ownPod = {
  metadata: {
    name: `vol3-${PVC}`,
    labels: { app: 'volatility3-analysis', 'kubevirt.io/vm': VM, 'kubevirt.io/memory-dump': PVC },
  },
};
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

  it('keeps a stable hook order when the memory-dump gate changes', async () => {
    hotplug = false;
    const { rerender, getByText } = render(tab());
    expect(getByText('UtilityVolumes')).toBeInTheDocument();
    hotplug = true;
    expect(() => rerender(tab())).not.toThrow();
    hotplug = false;
    expect(() => rerender(tab())).not.toThrow();
  });

  it('releases the previous finished dump, keeping its PVC, before dumping to a new PVC', async () => {
    let associated = true;
    const order: string[] = [];
    handler = (url, opts) => {
      if (url.endsWith(`/virtualmachines/${VM}`)) {
        return associated
          ? { status: { memoryDumpRequest: { claimName: PVC, phase: 'Completed' } } }
          : { status: {} };
      }
      if (url.endsWith('/removememorydump')) {
        order.push('remove');
        associated = false;
        return {};
      }
      if (url.endsWith('/persistentvolumeclaims') && opts?.method === 'POST') {
        order.push('create-pvc');
        return {};
      }
      if (url.endsWith('/memorydump')) {
        order.push('dump');
        return {};
      }
      return defaultHandler(url);
    };
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: /New Dump/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Dump$/ }));
    await waitFor(() => expect(order).toEqual(['remove', 'create-pvc', 'dump']));
    expect(
      calls((u, o) => u.includes(`/persistentvolumeclaims/${PVC}`) && o?.method === 'DELETE')
    ).toBe(0);
  });

  it('does not start a dump while another one is still running', async () => {
    handler = url => {
      if (url.endsWith(`/virtualmachines/${VM}`)) {
        return { status: { memoryDumpRequest: { claimName: PVC, phase: 'InProgress' } } };
      }
      return defaultHandler(url);
    };
    render(tab());
    await waitFor(() => expect(screen.getByRole('button', { name: /New Dump/ })).toBeDisabled());
    expect(calls((u, o) => u.endsWith('/persistentvolumeclaims') && o?.method === 'POST')).toBe(0);
    expect(calls(u => u.endsWith('/removememorydump'))).toBe(0);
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
      if (url.endsWith(`/pods/vol3-${PVC}`)) return ownPod;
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

describe('analysis pod', () => {
  const pod = buildAnalysisPod({
    podName: `vol3-${PVC}`,
    namespace: NS,
    vmName: VM,
    pvcName: PVC,
    forensic: { ...defaultForensicSettings, toolboxImage: 'registry-a.example/tools/vol3:1' },
    kernelRelease: '6.1.0-1-amd64',
  });

  it('is hardened: no SA token, no privilege escalation, no capabilities, non-root', () => {
    expect(pod.spec.automountServiceAccountToken).toBe(false);
    expect(pod.spec.securityContext).toMatchObject({ runAsNonRoot: true, runAsUser: 107 });
    for (const c of [...pod.spec.containers, ...(pod.spec.initContainers || [])]) {
      expect(c.securityContext).toEqual({
        allowPrivilegeEscalation: false,
        capabilities: { drop: ['ALL'] },
      });
    }
  });

  it('uses the configured images and mounts the dump read-only', () => {
    expect(pod.spec.containers[0].image).toBe('registry-a.example/tools/vol3:1');
    expect(pod.spec.initContainers?.[0].image).toBe(
      `${defaultForensicSettings.isfRegistry}/${defaultForensicSettings.isfRepo}:6.1.0-1-amd64${defaultForensicSettings.isfSuffix}`
    );
    expect(pod.spec.volumes[0].persistentVolumeClaim).toEqual({ claimName: PVC, readOnly: true });
  });

  it('is only recognised as ours with matching labels', () => {
    expect(isOwnAnalysisPod(pod, VM, PVC)).toBe(true);
    expect(isOwnAnalysisPod(ownPod, VM, PVC)).toBe(true);
    expect(isOwnAnalysisPod({ metadata: { labels: { app: 'other' } } }, VM, PVC)).toBe(false);
    expect(isOwnAnalysisPod(ownPod, 'vm-b', PVC)).toBe(false);
    expect(isOwnAnalysisPod(null, VM, PVC)).toBe(false);
  });

  it('does not delete a foreign pod that has the predictable name', async () => {
    const deleted = new Set<string>();
    handler = (url, opts) => {
      if (opts?.method === 'DELETE') {
        deleted.add(url);
        return {};
      }
      if (opts?.method === 'PUT') return {};
      if (deleted.has(url)) throw Object.assign(new Error('404 not found'), { status: 404 });
      if (url.endsWith(`/pods/vol3-${PVC}`))
        return { metadata: { name: `vol3-${PVC}`, labels: {} } };
      return defaultHandler(url);
    };
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: 'Delete dump' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.getByText(`Deleted ${PVC}`)).toBeInTheDocument(), {
      timeout: 6000,
    });
    expect(calls((u, o) => u.endsWith(`/pods/vol3-${PVC}`) && o?.method === 'DELETE')).toBe(0);
  }, 10000);

  describe('dump PVC size (as KubeVirt checks it)', () => {
    it('is memory request + 100Mi + the storage class filesystem overhead, in whole Gi', () => {
      // 8Gi VM on a class with 25% overhead -> KubeVirt wants 10365Mi
      expect(suggestPVCSize('8Gi', 0.25)).toBe('11Gi');
      expect(suggestPVCSize('8Gi', 0.06)).toBe('9Gi');
    });
    it('takes the class overhead, else the global one, else a safe 25%', () => {
      const cdi = { global: '0.06', storageClass: { flexvol: '0.25' } };
      expect(fsOverheadFor(cdi, 'flexvol')).toBe(0.25);
      expect(fsOverheadFor(cdi, 'other')).toBe(0.06);
      expect(fsOverheadFor({}, 'x')).toBe(0.055);
      expect(fsOverheadFor(null, 'x')).toBe(0.25);
    });
  });

  describe('MemoryDumpTab volume problems', () => {
    it('shows why a dump volume stays Pending', async () => {
      handler = url => {
        if (url.endsWith(`/virtualmachines/${VM}`)) {
          return { status: { memoryDumpRequest: { claimName: PVC, phase: 'InProgress' } } };
        }
        if (url.endsWith('/persistentvolumeclaims')) {
          return {
            items: [
              {
                metadata: { name: PVC, creationTimestamp: '2026-01-01T00:00:00Z' },
                spec: { resources: { requests: { storage: '9Gi' } } },
                status: { phase: 'Pending' },
              },
            ],
          };
        }
        if (url.includes('/events?')) {
          return {
            items: [
              { type: 'Normal', reason: 'Provisioning', message: 'provisioning' },
              {
                type: 'Warning',
                reason: 'ProvisioningFailed',
                message: 'Volumes of this type must be at least 100GB',
                lastTimestamp: '2026-01-01T00:01:00Z',
              },
            ],
          };
        }
        return defaultHandler(url);
      };
      render(tab());
      expect(
        await screen.findByText(
          /ProvisioningFailed: Volumes of this type must be at least 100GB/,
          {},
          { timeout: 5000 }
        )
      ).toBeInTheDocument();
    });

    it('creates the dump PVC with a larger size typed by the user, never smaller', async () => {
      handler = (url, opts) => {
        if (url.endsWith(`/virtualmachines/${VM}`)) return { status: {} };
        if (url.endsWith('/persistentvolumeclaims')) {
          return opts?.method === 'POST' ? {} : { items: [] };
        }
        if (url.endsWith('/memorydump')) return {};
        return defaultHandler(url);
      };
      render(tab());
      fireEvent.click(await screen.findByRole('button', { name: /New Dump/ }));
      const size = screen.getByLabelText('PVC Size');
      fireEvent.change(size, { target: { value: '1Mi' } });
      expect(screen.getByText(/^At least/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Dump$/ })).toBeDisabled();
      fireEvent.change(size, { target: { value: '100Gi' } });
      fireEvent.click(screen.getByRole('button', { name: /^Dump$/ }));
      await waitFor(() =>
        expect(
          request.mock.calls.some(
            ([u, o]: [string, any]) =>
              u.endsWith('/persistentvolumeclaims') &&
              o?.method === 'POST' &&
              JSON.parse(o.body).spec.resources.requests.storage === '100Gi'
          )
        ).toBe(true)
      );
    });

    it("picks the cluster's default storage class", async () => {
      handler = url => {
        if (url.includes('storageclasses')) {
          return {
            items: [
              { metadata: { name: 'a-large-only' } },
              {
                metadata: {
                  name: 'b-default',
                  annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' },
                },
              },
            ],
          };
        }
        return defaultHandler(url);
      };
      render(tab());
      fireEvent.click(await screen.findByRole('button', { name: /New Dump/ }));
      expect(await screen.findByText('b-default')).toBeInTheDocument();
    });
  });
});

describe('kernel symbols', () => {
  it('reads the live kernel from the guest agent, not the VMI status', async () => {
    handler = url =>
      url.endsWith('/virtualmachineinstances/vm1/guestosinfo')
        ? { os: { kernelRelease: '6.8.0-110-generic' } }
        : {};
    expect(await fetchLiveKernel(NS, 'vm1')).toBe('6.8.0-110-generic');
    handler = () => {
      throw new Error('503');
    };
    expect(await fetchLiveKernel(NS, 'vm1')).toBeUndefined();
  });

  it('prefers the kernel recorded with the dump, then the live one, then the status', () => {
    expect(analysisKernel({ kernelRelease: 'a' }, 'b', 'c')).toBe('a');
    expect(analysisKernel({}, 'b', 'c')).toBe('b');
    expect(analysisKernel(undefined, undefined, 'c')).toBe('c');
    expect(analysisKernel(undefined, undefined, undefined)).toBeUndefined();
  });

  it('reports a symbols image that cannot be pulled, and nothing else', () => {
    const img = 'ghcr.io/x/isf:6.8.0-147-generic-busybox';
    expect(
      isfPullError([
        { name: 'isf-init', image: img, state: { waiting: { reason: 'ImagePullBackOff' } } },
      ])
    ).toContain(img);
    expect(
      isfPullError([{ name: 'isf-init', state: { waiting: { reason: 'PodInitializing' } } }])
    ).toBe('');
    expect(isfPullError([{ name: 'other', state: { waiting: { reason: 'ErrImagePull' } } }])).toBe(
      ''
    );
  });
});

describe('previousDumpAction', () => {
  it('releases a finished dump, waits for a running one, ignores none or the same PVC', () => {
    expect(previousDumpAction(null, 'b')).toBe('none');
    expect(previousDumpAction({ claimName: 'b', phase: 'Completed' }, 'b')).toBe('none');
    expect(previousDumpAction({ claimName: 'a', phase: 'Completed' }, 'b')).toBe('release');
    expect(previousDumpAction({ claimName: 'a', phase: 'Failed' }, 'b')).toBe('release');
    expect(previousDumpAction({ claimName: 'a', phase: 'InProgress' }, 'b')).toBe('busy');
    expect(previousDumpAction({ claimName: 'a', phase: 'Dissociating' }, 'b')).toBe('busy');
  });
});

describe('vol-qemu', () => {
  it('the analysis container installs vol-qemu only from the pinned layer, then idles', () => {
    const pod = buildAnalysisPod({
      podName: 'p',
      namespace: NS,
      vmName: VM,
      pvcName: PVC,
      forensic: defaultForensicSettings,
    }) as any;
    const c = pod.spec.containers[0];
    expect(c.command).toEqual(['sh', '-c', VOL_QEMU_BOOTSTRAP]);
    expect(VOL_QEMU_BOOTSTRAP).toContain(`D = "${VOL_QEMU_LAYER}"`);
    expect(VOL_QEMU_BOOTSTRAP).toContain('hashlib.sha256(b).hexdigest() != D');
    expect(VOL_QEMU_BOOTSTRAP).toMatch(/exec sleep infinity$/);
    expect(VOL_QEMU_LAYER).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('reads the start script status from the log', () => {
    expect(volQemuState('')).toBeNull();
    expect(volQemuState('vol-qemu: in image\n')).toBe('image');
    expect(volQemuState('vol-qemu: downloaded sha256:abc\n')).toBe('downloaded');
    expect(volQemuState('vol-qemu: download failed: timeout\nvol-qemu: missing\n')).toBe('missing');
  });
});

describe('hugepages warning', () => {
  it('detects hugepage-backed guest memory', () => {
    expect(hugepagesPageSize({ memory: { guest: '8Gi', hugepages: { pageSize: '1Gi' } } })).toBe(
      '1Gi'
    );
    expect(hugepagesPageSize({ memory: { guest: '8Gi' } })).toBe('');
    expect(hugepagesPageSize(undefined)).toBe('');
  });

  it('blocks Dump on a hugepage VM until the restart risk is accepted', async () => {
    const hpVmi = {
      status: { phase: 'Running' },
      spec: { domain: { memory: { guest: '8Gi', hugepages: { pageSize: '1Gi' } } } },
    };
    render(
      <SnackbarProvider>
        <MemoryDumpTab vmName={VM} namespace={NS} vmiData={hpVmi as any} />
      </SnackbarProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: /New Dump/ }));
    expect(await screen.findByText(/VM restarts/)).toBeInTheDocument();
    const dump = screen.getByRole('button', { name: /^Dump$/ });
    expect(dump).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Dump anyway/ }));
    expect(dump).toBeEnabled();
  });

  it('shows no warning for a VM without hugepages', async () => {
    render(tab());
    fireEvent.click(await screen.findByRole('button', { name: /New Dump/ }));
    await screen.findByRole('button', { name: /^Dump$/ });
    expect(screen.queryByText(/VM restarts/)).not.toBeInTheDocument();
  });
});
