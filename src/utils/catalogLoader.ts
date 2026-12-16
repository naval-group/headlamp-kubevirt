import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import * as yaml from 'js-yaml';
import IMAGE_CATALOG, {
  CatalogImage,
  CatalogImageTag,
} from '../components/DataImportCrons/imageCatalog';
import { isValidCategory, isValidSourceType } from './catalogUtils';
import { getPluginSettings } from './pluginSettings';
import { getTrustedConfigNamespaces } from './trustedNamespaces';

const CATALOG_LABEL = 'headlamp-kubevirt.io/image-catalog';

interface ConfigMapCatalogSpec {
  kind?: string;
  name: string;
  description?: string;
  icon?: string;
  iconColor?: string;
  iconUrl?: string;
  osLabel?: string;
  defaultPreference?: string;
  recommendedSize?: string;
  category?: string;
  sourceType?: string;
  registry?: string;
  tags?: Array<string | CatalogImageTag>;
}

/** Parse a ConfigMap's spec data into a CatalogImage */
function parseConfigMapEntry(
  cmName: string,
  cmNamespace: string,
  specYaml: string
): CatalogImage | null {
  try {
    const spec = yaml.load(specYaml) as ConfigMapCatalogSpec;
    if (!spec?.name) return null;

    const id = `custom-${cmNamespace}-${cmName}`;

    // Parse tags — can be simple strings or extended objects
    const parsedTags: string[] = [];
    const extendedTags: CatalogImageTag[] = [];
    const tagOverrides: Record<string, { osLabel?: string; defaultPreference?: string }> = {};
    let defaultTag = '';

    if (Array.isArray(spec.tags)) {
      for (const tag of spec.tags) {
        if (typeof tag === 'string') {
          parsedTags.push(tag);
          extendedTags.push({ name: tag });
          if (!defaultTag) defaultTag = tag;
        } else {
          parsedTags.push(tag.name);
          extendedTags.push(tag);
          if (tag.default) defaultTag = tag.name;
          if (tag.osLabel || tag.defaultPreference) {
            tagOverrides[tag.name] = {
              osLabel: tag.osLabel,
              defaultPreference: tag.defaultPreference,
            };
          }
        }
      }
    }
    if (!defaultTag && parsedTags.length > 0) defaultTag = parsedTags[0];

    return {
      id,
      // Show where the entry comes from, so a ConfigMap in any namespace cannot pass itself off
      // as a built-in image or as another namespace's entry.
      name: `${spec.name} (${cmNamespace})`,
      specName: spec.name,
      description: spec.description || '',
      icon: spec.icon || 'mdi:package-variant',
      iconColor: spec.iconColor,
      iconUrl: spec.iconUrl,
      registry: spec.registry || '',
      tags: parsedTags,
      defaultTag,
      recommendedSize: spec.recommendedSize || '10Gi',
      osLabel: spec.osLabel || spec.name.toLowerCase().replace(/\s+/g, '-'),
      defaultPreference: spec.defaultPreference,
      tagOverrides: Object.keys(tagOverrides).length > 0 ? tagOverrides : undefined,
      category: isValidCategory(spec.category) ? spec.category : 'custom',
      sourceType: isValidSourceType(spec.sourceType) ? spec.sourceType : 'containerdisk',
      source: 'configmap',
      sourceRef: `${cmNamespace}/${cmName}`,
      extendedTags,
    };
  } catch {
    return null;
  }
}

interface CatalogConfigMapList {
  items?: Array<{
    metadata: { name: string; namespace: string };
    data?: Record<string, string>;
  }>;
}

/**
 * Fetch catalog ConfigMaps and parse them. By default they are read from all namespaces; with
 * `trustedNamespacesOnly` only from the trusted config namespaces (see trustedNamespaces.ts).
 */
export async function loadCustomCatalogEntries(
  options: { trustedNamespacesOnly?: boolean } = {}
): Promise<CatalogImage[]> {
  const selector = `labelSelector=${encodeURIComponent(CATALOG_LABEL + '=true')}`;
  let items: CatalogConfigMapList['items'] = [];
  if (options.trustedNamespacesOnly) {
    for (const ns of await getTrustedConfigNamespaces()) {
      try {
        const resp = (await ApiProxy.request(
          `/api/v1/namespaces/${encodeURIComponent(ns)}/configmaps?${selector}`
        )) as CatalogConfigMapList;
        items.push(...(resp?.items || []));
      } catch {
        // Namespace missing or not readable: skip it
      }
    }
  } else {
    try {
      const resp = (await ApiProxy.request(
        `/api/v1/configmaps?${selector}`
      )) as CatalogConfigMapList;
      items = resp?.items || [];
    } catch {
      return [];
    }
  }

  const entries: CatalogImage[] = [];
  for (const cm of items) {
    const specData = cm.data?.spec;
    if (specData) {
      const entry = parseConfigMapEntry(cm.metadata.name, cm.metadata.namespace, specData);
      if (entry) entries.push(entry);
    }
  }
  return entries;
}

/**
 * Get the full catalog: built-in entries + custom ConfigMap entries.
 * Built-in entries are always kept: a custom entry never replaces one, even with the same name.
 * Custom entries are shown with their namespace (e.g. "Ubuntu (tenant-a)").
 */
export async function getFullCatalog(): Promise<CatalogImage[]> {
  const custom = await loadCustomCatalogEntries({
    trustedNamespacesOnly: getPluginSettings().catalog.trustedNamespacesOnly,
  });
  const builtIn = IMAGE_CATALOG.map(img => ({ ...img, source: 'builtin' as const }));
  return [...builtIn, ...custom];
}

/** ConfigMap YAML for creating a new catalog entry */
export function buildCatalogConfigMap(
  name: string,
  namespace: string,
  spec: ConfigMapCatalogSpec
): Record<string, unknown> {
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      name: `catalog-${name.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`,
      namespace,
      labels: {
        [CATALOG_LABEL]: 'true',
      },
    },
    data: {
      spec: yaml.dump({ kind: 'ImageCatalogEntry', ...spec }, { lineWidth: -1, noRefs: true }),
    },
  };
}
