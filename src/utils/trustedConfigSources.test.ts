import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({ ApiProxy: { request: vi.fn() } }));

import { getFullCatalog } from './catalogLoader';
import { readFromConfigMap } from './metricsEndpoint';
import { savePluginSettings } from './pluginSettings';
import { discoverPrometheus } from './prometheus';

const request = ApiProxy.request as unknown as ReturnType<typeof vi.fn>;
const notFound = () => Promise.reject(Object.assign(new Error('not found'), { status: 404 }));

/** Route mocked API requests by exact URL; anything else is a 404. */
function routes(table: Record<string, unknown>) {
  request.mockImplementation((url: string) =>
    url in table ? Promise.resolve(table[url]) : notFound()
  );
}

const kubevirts = { items: [{ metadata: { namespace: 'virt-system' } }] };
const metricsCm = (url: string) => ({ data: { metricsEndpoint: url } });
const cmUrl = (ns: string) => `/api/v1/namespaces/${ns}/configmaps/headlamp-kubevirt-config`;
const requestedUrls = () => request.mock.calls.map(c => c[0] as string);

describe('metrics endpoint ConfigMap', () => {
  beforeEach(() => {
    request.mockReset();
  });

  it('reads only the trusted namespaces, KubeVirt namespace first', async () => {
    routes({ '/apis/kubevirt.io/v1/kubevirts': kubevirts });

    expect(await readFromConfigMap()).toEqual({ url: null, orgId: null, namespace: null });
    expect(requestedUrls()).toEqual([
      '/apis/kubevirt.io/v1/kubevirts',
      cmUrl('virt-system'),
      cmUrl('kubevirt'),
      cmUrl('monitoring'),
      cmUrl('headlamp'),
    ]);
  });

  it('ignores a ConfigMap in a tenant namespace and takes the first trusted one', async () => {
    routes({
      '/apis/kubevirt.io/v1/kubevirts': kubevirts,
      '/api/v1/configmaps?fieldSelector=metadata.name=headlamp-kubevirt-config': {
        items: [{ metadata: { namespace: 'tenant-a' }, data: metricsCm('https://x').data }],
      },
      [cmUrl('tenant-a')]: metricsCm('https://tenant-a.invalid'),
      [cmUrl('monitoring')]: metricsCm('/api/v1/namespaces/monitoring/services/prom:9090/proxy'),
      [cmUrl('headlamp')]: metricsCm('/api/v1/namespaces/headlamp/services/prom:9090/proxy'),
    });

    const res = await readFromConfigMap();
    expect(res.namespace).toBe('monitoring');
    expect(res.url).toBe('/api/v1/namespaces/monitoring/services/prom:9090/proxy');
    expect(requestedUrls().some(u => u.startsWith('/api/v1/configmaps'))).toBe(false);
  });

  it('falls back to the fixed list when the KubeVirt CR cannot be read', async () => {
    routes({ [cmUrl('kubevirt')]: metricsCm('/k') });
    expect((await readFromConfigMap()).namespace).toBe('kubevirt');
  });
});

describe('image catalog sources', () => {
  const catalogCm = (ns: string, name: string, registry: string) => ({
    metadata: { name: `catalog-${name.toLowerCase()}`, namespace: ns },
    data: { spec: `name: ${name}\nregistry: ${registry}\ntags: [latest]\n` },
  });
  const allUrl = '/api/v1/configmaps?labelSelector=headlamp-kubevirt.io%2Fimage-catalog%3Dtrue';

  beforeEach(() => {
    request.mockReset();
    localStorage.clear();
  });

  it('never lets a custom entry shadow a built-in one and shows its namespace', async () => {
    routes({ [allUrl]: { items: [catalogCm('tenant-a', 'Ubuntu', 'registry.invalid/ubuntu')] } });

    const catalog = await getFullCatalog();
    const ubuntus = catalog.filter(c => c.name.startsWith('Ubuntu'));
    expect(ubuntus.map(c => [c.name, c.registry, c.source])).toEqual([
      ['Ubuntu', 'quay.io/containerdisks/ubuntu', 'builtin'],
      ['Ubuntu (tenant-a)', 'registry.invalid/ubuntu', 'configmap'],
    ]);
    expect(ubuntus[1].specName).toBe('Ubuntu');
  });

  it('reads only trusted namespaces when the option is on', async () => {
    savePluginSettings({
      customLabelColumns: [],
      forensic: { toolboxImage: 'a/b:c', isfRegistry: 'r', isfRepo: 'r', isfSuffix: '' },
      guestfs: { image: '' },
      catalog: { trustedNamespacesOnly: true },
    });
    const nsUrl = (ns: string) =>
      `/api/v1/namespaces/${ns}/configmaps?labelSelector=headlamp-kubevirt.io%2Fimage-catalog%3Dtrue`;
    routes({
      '/apis/kubevirt.io/v1/kubevirts': kubevirts,
      [allUrl]: { items: [catalogCm('tenant-a', 'Evil', 'registry.invalid/evil')] },
      [nsUrl('kubevirt')]: { items: [catalogCm('kubevirt', 'Mirror', 'registry.invalid/m')] },
    });

    const custom = (await getFullCatalog()).filter(c => c.source === 'configmap');
    expect(custom.map(c => c.name)).toEqual(['Mirror (kubevirt)']);
    expect(requestedUrls()).not.toContain(allUrl);
    expect(requestedUrls()).toContain(nsUrl('virt-system'));
  });
});

describe('Prometheus auto-detect', () => {
  const svc = (ns: string, name: string, port: number) => ({
    metadata: { name, namespace: ns },
    spec: { ports: [{ port }] },
  });
  const svcUrl = (ns: string) => `/api/v1/namespaces/${ns}/services`;

  beforeEach(() => {
    request.mockReset();
  });

  it('only searches the monitoring namespaces, never all services', async () => {
    routes({
      '/api/v1/services': { items: [svc('tenant-a', 'prometheus', 9090)] },
      [svcUrl('tenant-a')]: { items: [svc('tenant-a', 'prometheus', 9090)] },
      [svcUrl('cattle-monitoring-system')]: {
        items: [svc('cattle-monitoring-system', 'rancher-monitoring-prometheus', 9090)],
      },
      '/api/v1/namespaces/cattle-monitoring-system/services/rancher-monitoring-prometheus:9090/proxy/api/v1/query?query=up':
        { data: { result: [] } },
    });

    const res = await discoverPrometheus();
    expect(res).toEqual({
      installed: true,
      available: true,
      baseUrl:
        '/api/v1/namespaces/cattle-monitoring-system/services/rancher-monitoring-prometheus:9090/proxy',
      namespace: 'cattle-monitoring-system',
      serviceName: 'rancher-monitoring-prometheus',
    });
    const urls = requestedUrls();
    expect(urls).not.toContain('/api/v1/services');
    expect(urls.some(u => u.includes('tenant-a'))).toBe(false);
    expect(urls.slice(0, 5)).toEqual(
      ['monitoring', 'prometheus', 'kube-prometheus', 'openshift-monitoring']
        .map(svcUrl)
        .concat([svcUrl('cattle-monitoring-system')])
    );
  });

  it('finds nothing when the only Prometheus is in a tenant namespace', async () => {
    routes({
      '/api/v1/services': { items: [svc('tenant-a', 'prometheus', 9090)] },
      [svcUrl('tenant-a')]: { items: [svc('tenant-a', 'prometheus', 9090)] },
    });
    expect((await discoverPrometheus()).installed).toBe(false);
  });
});
