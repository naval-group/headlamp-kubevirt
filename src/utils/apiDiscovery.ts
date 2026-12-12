import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';

/**
 * Whether the cluster serves `resource` in `groupVersion` (e.g. 'k8s.cni.cncf.io/v1',
 * 'network-attachment-definitions').
 *
 * Uses API discovery, which every authenticated user may read (system:discovery), so the
 * answer does not depend on the user's RBAC, unlike reading the CRD, which needs
 * cluster-scoped access to customresourcedefinitions. Only a 404 counts as not served.
 */
export async function isApiResourceServed(
  groupVersion: string,
  resource: string
): Promise<boolean> {
  try {
    const list = (await ApiProxy.request(`/apis/${groupVersion}`)) as {
      resources?: Array<{ name?: string }>;
    };
    return !!list?.resources?.some(r => r.name === resource);
  } catch (err) {
    // 404: the group/version is not served. Anything else (e.g. 502 right after login, network
    // error) does not tell us it is missing: assume it is served, the page shows its own errors.
    return (err as { status?: number })?.status !== 404;
  }
}
