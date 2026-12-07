import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMetricsEndpoint, saveMetricsEndpoint, useMetricsEndpoint } from './metricsEndpoint';

let cluster: string | null = 'site-a';
vi.mock('./currentCluster', () => ({ currentCluster: () => cluster }));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

const request = ApiProxy.request as unknown as ReturnType<typeof vi.fn>;
const promUrl = (name: string) => `/api/v1/namespaces/monitoring/services/${name}:9090/proxy`;

/**
 * Each cluster's plugin ConfigMap points at its own Prometheus; other clusters have none. The
 * module cache lives for the whole file, so every test uses clusters of its own.
 */
const configMaps: Record<string, string | undefined> = {
  'site-a': promUrl('prometheus-a'),
  'site-b': promUrl('prometheus-b'),
};

describe('metrics endpoint per cluster', () => {
  beforeEach(() => {
    cluster = 'site-a';
    localStorage.clear();
    request.mockReset();
    request.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/configmaps')) {
        const endpoint = configMaps[cluster ?? ''];
        return {
          items: endpoint
            ? [
                {
                  metadata: { namespace: 'kubevirt' },
                  data: { metricsEndpoint: endpoint },
                },
              ]
            : [],
        };
      }
      if (url.includes('/api/v1/query')) return { status: 'success', data: { result: [] } };
      throw Object.assign(new Error('not found'), { status: 404 });
    });
  });

  it("uses each cluster's own endpoint after a cluster switch", async () => {
    const { result, rerender } = renderHook(() => useMetricsEndpoint());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.baseUrl).toBe(promUrl('prometheus-a'));

    cluster = 'site-b';
    rerender();
    await waitFor(() => expect(result.current.baseUrl).toBe(promUrl('prometheus-b')));
    await waitFor(() => expect(result.current.loading).toBe(false));

    cluster = 'site-c';
    rerender();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.baseUrl).toBe('');
    expect(result.current.source).toBe('none');
  });

  it('keeps a browser override to the cluster it was saved for', async () => {
    cluster = 'site-d';
    await saveMetricsEndpoint(promUrl('prometheus-d'), 'localstorage', undefined, 'tenant-a');
    expect(localStorage.getItem('headlamp-kubevirt-metrics-endpoint:site-d')).toBe(
      promUrl('prometheus-d')
    );

    cluster = 'site-e';
    const { result } = renderHook(() => useMetricsEndpoint());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.baseUrl).toBe('');
    expect(result.current.source).toBe('none');
  });

  it('moves the old unkeyed browser override to the first cluster read', async () => {
    localStorage.setItem('headlamp-kubevirt-metrics-endpoint', promUrl('prometheus-old'));
    localStorage.setItem('headlamp-kubevirt-metrics-orgid', 'tenant-a');
    cluster = 'site-f';

    const { result, rerender } = renderHook(() => useMetricsEndpoint());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.baseUrl).toBe(promUrl('prometheus-old'));
    expect(result.current.orgId).toBe('tenant-a');
    expect(result.current.source).toBe('localstorage');
    expect(localStorage.getItem('headlamp-kubevirt-metrics-endpoint:site-f')).toBe(
      promUrl('prometheus-old')
    );
    expect(localStorage.getItem('headlamp-kubevirt-metrics-endpoint')).toBeNull();

    // Another cluster does not inherit it
    cluster = 'site-g';
    rerender();
    await waitFor(() => expect(result.current.source).toBe('none'));
  });

  it('clears only the current cluster override', async () => {
    cluster = 'site-h';
    await saveMetricsEndpoint(promUrl('prometheus-h'), 'localstorage');
    cluster = 'site-i';
    await saveMetricsEndpoint(promUrl('prometheus-i'), 'localstorage');
    await act(() => clearMetricsEndpoint());
    expect(localStorage.getItem('headlamp-kubevirt-metrics-endpoint:site-i')).toBeNull();
    expect(localStorage.getItem('headlamp-kubevirt-metrics-endpoint:site-h')).toBe(
      promUrl('prometheus-h')
    );
  });
});
