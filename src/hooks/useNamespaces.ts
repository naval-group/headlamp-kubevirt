import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { useEffect, useMemo, useState } from 'react';
import { KubeListResponse } from '../types';
import { currentCluster } from '../utils/currentCluster';

/** Namespace names are RFC 1123 (DNS-1123) labels. */
export function isValidNamespace(value: string): boolean {
  return value.length <= 63 && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(value);
}

/**
 * Namespaces from Headlamp's cluster setting "Allowed namespaces" (stored by Headlamp in
 * localStorage as `cluster_settings.<cluster>`). Users who may not list namespaces set it so
 * Headlamp knows which namespaces to use. Returns [] if unset or unreadable.
 */
export function getAllowedNamespaces(cluster: string | null = currentCluster()): string[] {
  if (!cluster) return [];
  try {
    const settings = JSON.parse(localStorage.getItem(`cluster_settings.${cluster}`) || '{}');
    const allowed = settings?.allowedNamespaces;
    return Array.isArray(allowed)
      ? allowed.filter((ns): ns is string => typeof ns === 'string' && isValidNamespace(ns))
      : [];
  } catch {
    return [];
  }
}

/**
 * Namespaces to offer in a namespace picker: the cluster's namespaces when the user may list
 * them, plus Headlamp's allowed namespaces setting and any `extra` names (e.g. the current
 * value), sorted and de-duplicated.
 *
 * Listing namespaces needs cluster-wide `list` on namespaces, which namespace-scoped users do
 * not have (403); pickers must therefore also accept free text (see NamespaceAutocomplete).
 */
export function useNamespaces(extra: Array<string | undefined | null> = []): {
  namespaces: string[];
  /** false when listing namespaces failed (e.g. 403) */
  canList: boolean;
} {
  const [listed, setListed] = useState<string[]>([]);
  const [canList, setCanList] = useState(true);
  const cluster = currentCluster();

  useEffect(() => {
    let cancelled = false;
    ApiProxy.request('/api/v1/namespaces')
      .then((resp: KubeListResponse<{ metadata: { name: string } }>) => {
        if (cancelled) return;
        setListed(resp?.items?.map(ns => ns.metadata.name) || []);
        setCanList(true);
      })
      .catch(() => {
        if (cancelled) return;
        setListed([]);
        setCanList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cluster]);

  const extraKey = extra.filter(Boolean).join(',');
  const namespaces = useMemo(
    () =>
      [...new Set([...listed, ...getAllowedNamespaces(cluster), ...extraKey.split(',')])]
        .filter(Boolean)
        .sort(),
    [listed, cluster, extraKey]
  );

  return { namespaces, canList };
}
