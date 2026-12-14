import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readClusterConfig } from './clusterConfig';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
  K8s: { useCluster: () => 'site-a' },
}));

const request = vi.mocked(ApiProxy.request);
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

function serve(kubevirts: () => Promise<unknown>, configMap: () => Promise<unknown>) {
  request.mockImplementation(((path: string) =>
    path.endsWith('/kubevirts') ? kubevirts() : configMap()) as typeof ApiProxy.request);
}

describe('readClusterConfig', () => {
  afterEach(() => request.mockReset());

  it('reads the ConfigMap in the namespace KubeVirt is installed in', async () => {
    serve(
      async () => ({ items: [{ metadata: { namespace: 'openshift-cnv' } }] }),
      async () => ({ data: { 'multus.namespaceIsolation': 'true' } })
    );
    const result = await readClusterConfig();
    expect(result).toEqual({
      data: { 'multus.namespaceIsolation': 'true' },
      namespace: 'openshift-cnv',
      error: null,
    });
    expect(request).toHaveBeenCalledWith(
      '/api/v1/namespaces/openshift-cnv/configmaps/headlamp-kubevirt-config'
    );
  });

  it('falls back to "kubevirt" when the KubeVirt CR may not be read', async () => {
    serve(
      () => Promise.reject(httpError(403)),
      async () => ({ data: { a: 'b' } })
    );
    expect(await readClusterConfig()).toEqual({
      data: { a: 'b' },
      namespace: 'kubevirt',
      error: null,
    });
  });

  it('reports an error, not an empty config, when the KubeVirt lookup fails (502)', async () => {
    serve(
      () => Promise.reject(httpError(502)),
      () => Promise.reject(httpError(404))
    );
    const result = await readClusterConfig();
    expect(result.error).toMatch(/502/);
    // The ConfigMap was not looked up in a guessed namespace
    expect(request).toHaveBeenCalledTimes(1);
  });
});
