/**
 * Helpers for choosing NetworkAttachmentDefinitions (NADs) for a VM interface.
 *
 * Multus resolves `networkName: <name>` in the pod's (VM's) namespace and
 * `networkName: <namespace>/<name>` in the given namespace, so NADs from other namespaces
 * are stored with their namespace prefix and NADs from the VM's own namespace without it.
 */

import { parseNamespaceList } from './clusterConfig';

export interface NadRef {
  namespace: string;
  name: string;
}

export interface NadOption {
  /** Value stored in spec.template.spec.networks[].multus.networkName */
  value: string;
  namespace: string;
  name: string;
  /** Not in the listed NADs (e.g. already set on the VM but not readable/listed) */
  unlisted?: boolean;
}

/** Split a multus networkName into namespace and name (no prefix = the VM's namespace). */
export function parseNadRef(networkName: string, vmNamespace: string): NadRef {
  const idx = networkName.indexOf('/');
  if (idx > 0) {
    return { namespace: networkName.slice(0, idx), name: networkName.slice(idx + 1) };
  }
  return { namespace: vmNamespace, name: networkName };
}

/** The networkName to store for a NAD: plain name in the VM's namespace, else namespace/name. */
export function toNadRef(nadNamespace: string, nadName: string, vmNamespace: string): string {
  return nadNamespace === vmNamespace ? nadName : `${nadNamespace}/${nadName}`;
}

/**
 * Mirror of the Multus `namespaceIsolation` setting ("true" / "false"), in the cluster-wide
 * headlamp-kubevirt-config ConfigMap. Display only: Multus enforces it, the plugin uses it to
 * list the NADs a VM can actually use.
 */
export const MULTUS_NAMESPACE_ISOLATION_KEY = 'multus.namespaceIsolation';
/** Mirror of the Multus `globalNamespaces` setting: comma-separated namespaces. */
export const MULTUS_GLOBAL_NAMESPACES_KEY = 'multus.globalNamespaces';

export interface MultusConfig {
  /** VMs may only use NADs from their own namespace and the global namespaces */
  namespaceIsolation: boolean;
  /** Namespaces whose NADs VMs in any namespace may use */
  globalNamespaces: string[];
}

/** Multus settings from the cluster-wide plugin config data. */
export function parseMultusConfig(data: Record<string, string> | undefined): MultusConfig {
  return {
    namespaceIsolation:
      (data?.[MULTUS_NAMESPACE_ISOLATION_KEY] || '').trim().toLowerCase() === 'true',
    globalNamespaces: parseNamespaceList(data?.[MULTUS_GLOBAL_NAMESPACES_KEY]),
  };
}

/**
 * Which namespaces to list NADs from (undefined = all namespaces, one cluster-wide list).
 * - namespace isolation on: the VM's namespace plus each global namespace, one request per
 *   namespace, so it works for users who may not list NADs cluster-wide, and Headlamp's
 *   allowed namespaces do not hide the global namespaces
 * - isolation off: all namespaces; if the user may not list NADs cluster-wide, the VM's
 *   namespace plus the global namespaces (if any are set)
 */
export function nadListNamespaces(
  vmNamespace: string,
  multus: MultusConfig,
  allNamespacesForbidden: boolean
): string[] | undefined {
  if (!multus.namespaceIsolation && !allNamespacesForbidden) return undefined;
  return [vmNamespace, ...multus.globalNamespaces.filter(ns => ns !== vmNamespace)];
}

/**
 * Build the dropdown options: the VM's own namespace first, then the other namespaces
 * alphabetically, names sorted within a namespace. Values already used by the VM are always
 * included so editing an existing VM never drops them.
 */
export function buildNadOptions(
  nads: Array<{ namespace: string; name: string }>,
  vmNamespace: string,
  currentValues: string[] = []
): NadOption[] {
  const byValue = new Map<string, NadOption>();
  for (const nad of nads) {
    const value = toNadRef(nad.namespace, nad.name, vmNamespace);
    byValue.set(value, { value, namespace: nad.namespace, name: nad.name });
  }
  for (const current of currentValues) {
    if (!current) continue;
    const ref = parseNadRef(current, vmNamespace);
    const value = toNadRef(ref.namespace, ref.name, vmNamespace);
    if (!byValue.has(value)) byValue.set(value, { value, ...ref, unlisted: true });
  }
  return Array.from(byValue.values()).sort((a, b) => {
    if (a.namespace !== b.namespace) {
      if (a.namespace === vmNamespace) return -1;
      if (b.namespace === vmNamespace) return 1;
      return a.namespace.localeCompare(b.namespace);
    }
    return a.name.localeCompare(b.name);
  });
}

/**
 * The option for a stored networkName. Compared after normalising, so `ns/name` for a NAD in the
 * VM's own namespace finds the option stored as plain `name` (and the other way round).
 */
export function findNadOption(
  options: NadOption[],
  networkName: string | undefined,
  vmNamespace: string
): NadOption | null {
  if (!networkName) return null;
  const ref = parseNadRef(networkName, vmNamespace);
  const value = toNadRef(ref.namespace, ref.name, vmNamespace);
  return options.find(o => o.value === value) || null;
}
