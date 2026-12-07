import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { currentCluster } from './currentCluster';

const CONFIGMAP_NAME = 'headlamp-kubevirt-config';
const CONFIGMAP_KEY = 'metricsEndpoint';
const CONFIGMAP_ORGID_KEY = 'metricsOrgId';
const LOCALSTORAGE_KEY = 'headlamp-kubevirt-metrics-endpoint';
const LOCALSTORAGE_ORGID_KEY = 'headlamp-kubevirt-metrics-orgid';

// ── Per-cluster cache ──────────────────────────────────────────────────
// Each cluster has its own metrics endpoint, and the browser override is per cluster too:
// Headlamp switches clusters without reloading the plugin.

interface CacheEntry {
  endpoint: string | null;
  orgId: string | null;
  source: MetricsEndpointState['source'];
  cmNamespace: string | null;
  resolved: boolean;
}

const cache = new Map<string, CacheEntry>();
const listeners: Array<() => void> = [];

function clusterKey(): string {
  return currentCluster() ?? '';
}

function cacheEntry(cluster: string): CacheEntry {
  let entry = cache.get(cluster);
  if (!entry) {
    entry = { endpoint: null, orgId: null, source: 'none', cmNamespace: null, resolved: false };
    cache.set(cluster, entry);
  }
  return entry;
}

/** localStorage key of the browser override for `cluster` (unkeyed outside a cluster). */
function lsKey(base: string, cluster: string): string {
  return cluster ? `${base}:${cluster}` : base;
}

function notify() {
  listeners.forEach(fn => fn());
}

// ── Public types ───────────────────────────────────────────────────────

interface MetricsEndpointData {
  baseUrl: string;
  orgId: string;
  available: boolean;
  loading: boolean;
  source: 'configmap' | 'localstorage' | 'none';
}

export interface MetricsEndpointState extends MetricsEndpointData {
  /** Make a request to the metrics endpoint with proper headers (org ID). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request: (path: string) => Promise<any>;
}

export interface TestResult {
  ok: boolean;
  count: number;
  error?: string;
}

// ── Helpers: build request options with optional org ID header ──────────

function metricsRequestOpts(orgId?: string | null): Record<string, unknown> {
  if (orgId) return { headers: { 'X-Scope-OrgID': orgId } };
  return {};
}

/** Make a metrics API request with optional org ID header.
 * External URLs (https:// or http://) are fetched directly,
 * K8s proxy paths are routed through ApiProxy. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function metricsRequest(url: string, orgId?: string | null): Promise<any> {
  const isExternal = url.startsWith('https://') || url.startsWith('http://');
  if (isExternal) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (orgId) headers['X-Scope-OrgID'] = orgId;
    return fetch(url, { headers }).then(resp => {
      if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
      return resp.json();
    });
  }
  return ApiProxy.request(url, metricsRequestOpts(orgId));
}

// ── Read functions ─────────────────────────────────────────────────────

/** Check known namespaces + KubeVirt namespace for the config ConfigMap. */
async function readFromConfigMap(): Promise<{
  url: string | null;
  orgId: string | null;
  namespace: string | null;
}> {
  const namespacesToCheck = new Set(['kubevirt', 'monitoring', 'default', 'headlamp']);

  // Also check the namespace where KubeVirt is actually installed
  try {
    const kvResp = (await ApiProxy.request('/apis/kubevirt.io/v1/kubevirts')) as {
      items?: Array<{ metadata: { namespace: string } }>;
    };
    const kvNs = kvResp?.items?.[0]?.metadata?.namespace;
    if (kvNs) namespacesToCheck.add(kvNs);
  } catch {
    // KubeVirt API not available, continue with defaults
  }

  // Use a label selector to find the ConfigMap across all namespaces in a single call
  // This avoids 404 noise from probing individual namespaces
  try {
    const allCMs = (await ApiProxy.request(
      `/api/v1/configmaps?fieldSelector=metadata.name=${CONFIGMAP_NAME}`
    )) as { items?: Array<{ metadata: { namespace: string }; data?: Record<string, string> }> };
    for (const cm of allCMs?.items || []) {
      if (cm?.data?.[CONFIGMAP_KEY]) {
        return {
          url: cm.data[CONFIGMAP_KEY],
          orgId: cm.data[CONFIGMAP_ORGID_KEY] || null,
          namespace: cm.metadata.namespace,
        };
      }
    }
  } catch {
    // ConfigMap API not accessible
  }
  return { url: null, orgId: null, namespace: null };
}

function readFromLocalStorage(cluster: string): { url: string | null; orgId: string | null } {
  try {
    const urlKey = lsKey(LOCALSTORAGE_KEY, cluster);
    const orgIdKey = lsKey(LOCALSTORAGE_ORGID_KEY, cluster);
    // Older versions kept one override for all clusters: move it to the first cluster read, so
    // existing single-cluster setups keep their endpoint and other clusters do not inherit it.
    const legacyUrl = localStorage.getItem(LOCALSTORAGE_KEY);
    if (cluster && legacyUrl && !localStorage.getItem(urlKey)) {
      localStorage.setItem(urlKey, legacyUrl);
      const legacyOrgId = localStorage.getItem(LOCALSTORAGE_ORGID_KEY);
      if (legacyOrgId) localStorage.setItem(orgIdKey, legacyOrgId);
      else localStorage.removeItem(orgIdKey);
    }
    if (cluster) {
      localStorage.removeItem(LOCALSTORAGE_KEY);
      localStorage.removeItem(LOCALSTORAGE_ORGID_KEY);
    }
    return {
      url: localStorage.getItem(urlKey) || null,
      orgId: localStorage.getItem(orgIdKey) || null,
    };
  } catch {
    return { url: null, orgId: null };
  }
}

/**
 * Resolve the endpoint of `cluster` (the one shown): localStorage (user override) > ConfigMap
 * (cluster default) > none
 */
async function resolveEndpoint(cluster: string): Promise<{
  url: string | null;
  orgId: string | null;
  source: MetricsEndpointState['source'];
  cmNamespace: string | null;
}> {
  const ls = readFromLocalStorage(cluster);
  if (ls.url) return { url: ls.url, orgId: ls.orgId, source: 'localstorage', cmNamespace: null };

  const cm = await readFromConfigMap();
  if (cm.url) {
    return { url: cm.url, orgId: cm.orgId, source: 'configmap', cmNamespace: cm.namespace };
  }

  return { url: null, orgId: null, source: 'none', cmNamespace: null };
}

// ── Write functions ────────────────────────────────────────────────────

export async function saveMetricsEndpoint(
  url: string,
  target: 'localstorage' | 'configmap',
  namespace?: string,
  orgId?: string
): Promise<void> {
  const cluster = clusterKey();
  const entry = cacheEntry(cluster);
  if (target === 'localstorage') {
    localStorage.setItem(lsKey(LOCALSTORAGE_KEY, cluster), url);
    if (orgId) localStorage.setItem(lsKey(LOCALSTORAGE_ORGID_KEY, cluster), orgId);
    else localStorage.removeItem(lsKey(LOCALSTORAGE_ORGID_KEY, cluster));
  } else if (target === 'configmap') {
    if (!namespace) throw new Error('Namespace required for ConfigMap save');
    const data: Record<string, string> = { [CONFIGMAP_KEY]: url };
    if (orgId) data[CONFIGMAP_ORGID_KEY] = orgId;

    const existing = await ApiProxy.request(
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps/${CONFIGMAP_NAME}`
    ).catch(() => null);

    if (existing) {
      await ApiProxy.patch(
        `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps/${CONFIGMAP_NAME}`,
        { data }
      );
    } else {
      await ApiProxy.post(`/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps`, {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name: CONFIGMAP_NAME, namespace },
        data,
      });
    }
  }

  entry.endpoint = url;
  entry.orgId = orgId || null;
  entry.source = target;
  if (target === 'configmap') entry.cmNamespace = namespace || null;
  entry.resolved = true;
  notify();
}

export async function clearMetricsEndpoint(): Promise<void> {
  const cluster = clusterKey();
  const entry = cacheEntry(cluster);
  localStorage.removeItem(lsKey(LOCALSTORAGE_KEY, cluster));
  localStorage.removeItem(lsKey(LOCALSTORAGE_ORGID_KEY, cluster));

  // Delete ConfigMap if it exists
  if (entry.cmNamespace) {
    try {
      await ApiProxy.request(
        `/api/v1/namespaces/${encodeURIComponent(entry.cmNamespace)}/configmaps/${CONFIGMAP_NAME}`,
        { method: 'DELETE' }
      );
    } catch {
      // ConfigMap may already be gone
    }
  }

  entry.endpoint = null;
  entry.orgId = null;
  entry.source = 'none';
  entry.cmNamespace = null;
  entry.resolved = true;
  notify();
}

// ── Test function ──────────────────────────────────────────────────────

export async function testMetricsEndpoint(url: string, orgId?: string): Promise<TestResult> {
  let lastError: string | undefined;

  for (const query of ['up', 'kubevirt_info']) {
    try {
      const queryUrl = `${url}/api/v1/query?query=${encodeURIComponent(query)}`;
      const resp = (await metricsRequest(queryUrl, orgId)) as Record<string, unknown>;
      if (resp?.status !== 'success') continue;
      const results = ((resp.data as Record<string, unknown>)?.result as unknown[]) || [];
      return { ok: true, count: results.length };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, count: 0, error: lastError || 'Endpoint not reachable' };
}

// ── React hook ─────────────────────────────────────────────────────────

export function useMetricsEndpoint(): MetricsEndpointState {
  // The endpoint of the cluster shown: resolved again when the user switches cluster
  const cluster = clusterKey();
  const initialState = (): MetricsEndpointData => {
    const entry = cacheEntry(cluster);
    return {
      baseUrl: entry.endpoint || '',
      orgId: entry.orgId || '',
      available: false,
      loading: !entry.resolved || !!entry.endpoint,
      source: entry.source,
    };
  };
  const [state, setState] = useState<MetricsEndpointData>(initialState);

  useEffect(() => {
    let cancelled = false;
    const entry = cacheEntry(cluster);
    // Do not show the previous cluster's endpoint while this one resolves
    setState(initialState());

    const syncState = async () => {
      const { endpoint, orgId, source } = entry;
      if (!endpoint) {
        if (!cancelled)
          setState({ baseUrl: '', orgId: '', available: false, loading: false, source: 'none' });
        return;
      }
      const test = await testMetricsEndpoint(endpoint, orgId || undefined);
      if (!cancelled) {
        setState({
          baseUrl: endpoint,
          orgId: orgId || '',
          available: test.ok,
          loading: false,
          source,
        });
      }
    };

    const resolve = async () => {
      if (!entry.resolved) {
        const { url, orgId, source, cmNamespace } = await resolveEndpoint(cluster);
        // A save/clear while resolving wins over this older answer
        if (!entry.resolved) {
          entry.endpoint = url;
          entry.orgId = orgId;
          entry.source = source;
          entry.cmNamespace = cmNamespace;
          entry.resolved = true;
        }
      }
      if (cancelled) return;
      await syncState();
    };

    resolve();
    listeners.push(syncState);

    return () => {
      cancelled = true;
      const idx = listeners.indexOf(syncState);
      if (idx >= 0) listeners.splice(idx, 1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cluster]);

  const request = useCallback(
    (path: string) => metricsRequest(path, state.orgId || undefined),
    [state.orgId]
  );

  return useMemo(() => ({ ...state, request }), [state, request]);
}
