import { beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const request = vi.fn();
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: (...args: any[]) => request(...args) },
}));

import { assertNoDiskInspector } from './diskInspector';

beforeEach(() => {
  request.mockReset();
});

describe('assertNoDiskInspector', () => {
  it('throws while an inspector VMI for the VM exists', async () => {
    request.mockResolvedValue({ items: [{ metadata: { name: 'inspector-vm-vm-a' } }] });
    await expect(assertNoDiskInspector('tenant-a', 'vm-a')).rejects.toThrow(/Disk Inspector/);
    expect(decodeURIComponent(String(request.mock.calls[0][0]))).toContain(
      '/namespaces/tenant-a/virtualmachineinstances?labelSelector=app=kubevirt-guestfs,kubevirt.io/vm=vm-a'
    );
  });

  it('passes when there is none, or it is being deleted', async () => {
    request.mockResolvedValue({ items: [] });
    await expect(assertNoDiskInspector('tenant-a', 'vm-a')).resolves.toBeUndefined();
    request.mockResolvedValue({
      items: [{ metadata: { name: 'x', deletionTimestamp: '2026-01-01T00:00:00Z' } }],
    });
    await expect(assertNoDiskInspector('tenant-a', 'vm-a')).resolves.toBeUndefined();
  });

  it('does not block when the check cannot be made (e.g. 403)', async () => {
    request.mockRejectedValue(new Error('403 forbidden'));
    await expect(assertNoDiskInspector('tenant-a', 'vm-a')).resolves.toBeUndefined();
  });
});
