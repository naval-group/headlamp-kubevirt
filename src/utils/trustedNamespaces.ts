import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';

/**
 * Namespaces whose plugin configuration (metrics endpoint ConfigMap, optionally catalog entries)
 * is trusted, in lookup order, after the namespace KubeVirt is installed in.
 *
 * Config is only read from these namespaces because users who can edit their own namespace can
 * create ConfigMaps there, and must not be able to change what other users (admins) see.
 * `monitoring` is kept so existing installs that store the metrics ConfigMap there keep working.
 */
export const TRUSTED_CONFIG_NAMESPACES = ['kubevirt', 'monitoring', 'headlamp'];

/** Namespace of the KubeVirt CR, or null if it cannot be read. */
export async function getKubeVirtNamespace(): Promise<string | null> {
  try {
    const kvResp = (await ApiProxy.request('/apis/kubevirt.io/v1/kubevirts')) as {
      items?: Array<{ metadata?: { namespace?: string } }>;
    };
    return kvResp?.items?.[0]?.metadata?.namespace || null;
  } catch {
    return null;
  }
}

/** Trusted namespaces in lookup order: the KubeVirt namespace first, then the fixed list. */
export async function getTrustedConfigNamespaces(): Promise<string[]> {
  const kvNs = await getKubeVirtNamespace();
  return Array.from(new Set([...(kvNs ? [kvNs] : []), ...TRUSTED_CONFIG_NAMESPACES]));
}
