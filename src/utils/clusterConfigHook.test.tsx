import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearClusterConfigCache, useClusterConfig } from './clusterConfig';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
  K8s: { useCluster: () => 'site-a' },
}));

const request = vi.mocked(ApiProxy.request);
const kubevirts = { items: [{ metadata: { namespace: 'kubevirt' } }] };

describe('useClusterConfig', () => {
  afterEach(() => {
    request.mockReset();
    clearClusterConfigCache();
  });

  it('keeps the last good config when a later read fails (e.g. 502)', async () => {
    request.mockImplementation((async (path: string) => {
      if (path.endsWith('/kubevirts')) return kubevirts;
      return { data: { metricsDisabled: 'true', 'multus.namespaceIsolation': 'true' } };
    }) as unknown as typeof ApiProxy.request);
    const { result } = renderHook(() => useClusterConfig());
    await waitFor(() => expect(result.current.data.metricsDisabled).toBe('true'));

    request.mockImplementation((async (path: string) => {
      if (path.endsWith('/kubevirts')) return kubevirts;
      throw Object.assign(new Error('502 Bad Gateway'), { status: 502 });
    }) as unknown as typeof ApiProxy.request);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toMatch(/502/));

    expect(result.current.loaded).toBe(true);
    expect(result.current.data).toEqual({
      metricsDisabled: 'true',
      'multus.namespaceIsolation': 'true',
    });
  });
});
