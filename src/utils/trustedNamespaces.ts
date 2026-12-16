import { getKubeVirtNamespace } from './clusterConfig';

/**
 * Namespaces whose plugin configuration (metrics endpoint ConfigMap, optionally catalog entries)
 * is trusted, in lookup order, after the namespace KubeVirt is installed in.
 *
 * Config is only read from these namespaces because users who can edit their own namespace can
 * create ConfigMaps there, and must not be able to change what other users (admins) see.
 * `monitoring` is kept so existing installs that store the metrics ConfigMap there keep working.
 */
export const TRUSTED_CONFIG_NAMESPACES = ['kubevirt', 'monitoring', 'headlamp'];

/** Trusted namespaces in lookup order: the KubeVirt namespace first, then the fixed list. */
export async function getTrustedConfigNamespaces(): Promise<string[]> {
  let kvNs: string | null = null;
  try {
    kvNs = await getKubeVirtNamespace();
  } catch {
    // KubeVirt CR not readable right now: the fixed list still applies
  }
  return Array.from(new Set([...(kvNs ? [kvNs] : []), ...TRUSTED_CONFIG_NAMESPACES]));
}
