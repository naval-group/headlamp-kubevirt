import '@testing-library/jest-dom/vitest';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consoleSessionKey } from './consoleSession';
import { TerminalPanel, VNCPanel } from './VMConsole';

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options: Record<string, unknown> = {};
    cols = 80;
    rows = 30;
    loadAddon() {}
    open() {}
    onData() {}
    attachCustomKeyEventHandler() {}
    write() {}
    writeln() {}
    dispose() {}
    getSelection() {
      return '';
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock('@novnc/novnc/lib/rfb', () => ({
  default: class {
    addEventListener() {}
    disconnect() {}
  },
}));
// The real plugin useTranslation loads translations asynchronously and sets state when done,
// which can land after the test environment is torn down ("window is not defined")
vi.mock('@kinvolk/headlamp-plugin/lib', async importOriginal => ({
  ...(await importOriginal<typeof import('@kinvolk/headlamp-plugin/lib')>()),
  useTranslation: () => ({ t: (s: string) => s }),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: vi.fn(), stream: vi.fn() }));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({ Dialog: () => null }));
vi.mock('../../hooks/useVMActions', () => ({ default: () => ({ actions: [] }) }));
vi.mock('../VirtualMachines/VirtualMachine', () => ({ default: class {} }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (s: string) => s }),
  // Headlamp's i18n setup (loaded by some plugin lib components) registers this plugin
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

class ResizeObserverStub {
  observe() {}
  disconnect() {}
}
(globalThis as any).ResizeObserver = ResizeObserverStub;

function makeVm(overrides: { resourceVersion?: string; printableStatus?: string } = {}) {
  const jsonData = {
    kind: 'VirtualMachine',
    metadata: {
      name: 'vm-a',
      namespace: 'tenant-a',
      resourceVersion: overrides.resourceVersion || '1',
    },
    status: { printableStatus: overrides.printableStatus || 'Running' },
  };
  const conn = { cancel: vi.fn(), getSocket: () => ({} as WebSocket) };
  return {
    cluster: 'cluster-a',
    jsonData,
    getName: () => 'vm-a',
    getNamespace: () => 'tenant-a',
    exec: vi.fn(() => conn),
    vnc: vi.fn(() => conn),
  } as any;
}

describe('consoleSessionKey', () => {
  it('ignores updates that do not change the session', () => {
    const a = makeVm({ resourceVersion: '1' });
    const b = makeVm({ resourceVersion: '2' });
    expect(consoleSessionKey(a)).toBe(consoleSessionKey(b));
  });

  it('changes when the VM stops or restarts', () => {
    expect(consoleSessionKey(makeVm())).not.toBe(
      consoleSessionKey(makeVm({ printableStatus: 'Stopping' }))
    );
  });

  it('changes when the VMI is replaced or moves', () => {
    const vmi = (uid: string, nodeName: string) => ({
      jsonData: {
        kind: 'VirtualMachineInstance',
        metadata: { name: 'vm-a', namespace: 'tenant-a', uid },
        status: { phase: 'Running', nodeName },
      },
    });
    expect(consoleSessionKey(vmi('uid-1', 'node-a'))).toBe(
      consoleSessionKey(vmi('uid-1', 'node-a'))
    );
    expect(consoleSessionKey(vmi('uid-1', 'node-a'))).not.toBe(
      consoleSessionKey(vmi('uid-2', 'node-a'))
    );
    expect(consoleSessionKey(vmi('uid-1', 'node-a'))).not.toBe(
      consoleSessionKey(vmi('uid-1', 'node-b'))
    );
  });
});

describe('console panels', () => {
  let first: any;

  beforeEach(() => {
    first = makeVm({ resourceVersion: '1' });
  });

  it('serial console does not reconnect on a VM update with the same identity', async () => {
    const { rerender } = render(<TerminalPanel item={first} active onStatusChange={() => {}} />);
    await act(async () => {});
    // The panel connects once more when its container element mounts.
    const connects = first.exec.mock.calls.length;
    expect(connects).toBeGreaterThan(0);
    const conn = first.exec.mock.results[connects - 1].value;
    const cancels = conn.cancel.mock.calls.length;

    const updated = makeVm({ resourceVersion: '2' });
    rerender(<TerminalPanel item={updated} active onStatusChange={() => {}} />);
    await act(async () => {});
    expect(first.exec).toHaveBeenCalledTimes(connects);
    expect(updated.exec).not.toHaveBeenCalled();
    expect(conn.cancel).toHaveBeenCalledTimes(cancels);

    const restarted = makeVm({ resourceVersion: '3', printableStatus: 'Starting' });
    rerender(<TerminalPanel item={restarted} active onStatusChange={() => {}} />);
    await act(async () => {});
    expect(restarted.exec).toHaveBeenCalledTimes(1);
  });

  it('VNC console does not reconnect on a VM update with the same identity', async () => {
    const { rerender } = render(
      <VNCPanel item={first} vm={first} active onStatusChange={() => {}} />
    );
    await act(async () => {});
    expect(first.vnc).toHaveBeenCalledTimes(1);

    const updated = makeVm({ resourceVersion: '2' });
    rerender(<VNCPanel item={updated} vm={updated} active onStatusChange={() => {}} />);
    await act(async () => {});
    expect(first.vnc).toHaveBeenCalledTimes(1);
    expect(updated.vnc).not.toHaveBeenCalled();
    expect(first.vnc.mock.results[0].value.cancel).not.toHaveBeenCalled();

    const restarted = makeVm({ resourceVersion: '3', printableStatus: 'Starting' });
    rerender(<VNCPanel item={restarted} vm={restarted} active onStatusChange={() => {}} />);
    await act(async () => {});
    expect(restarted.vnc).toHaveBeenCalledTimes(1);
  });
});
