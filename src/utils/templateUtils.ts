import * as yaml from 'js-yaml';

/** Standard options for YAML dump across the plugin */
export const YAML_DUMP_OPTIONS: yaml.DumpOptions = { lineWidth: -1, noRefs: true };

/** Dump an object to YAML with standard options */
export function dumpYaml(obj: unknown): string {
  return yaml.dump(obj, YAML_DUMP_OPTIONS);
}

/** Parse YAML to object, returns null on error */
export function parseYaml<T = Record<string, unknown>>(text: string): T | null {
  try {
    return yaml.load(text, { schema: yaml.JSON_SCHEMA }) as T;
  } catch {
    return null;
  }
}

/**
 * Matches a parameter reference: `${NAME}` (string substitution) or `${{NAME}}`
 * (typed substitution, see processTemplateObject).
 */
const PARAM_REF = /\$\{\{([a-zA-Z0-9_]+)\}\}|\$\{([a-zA-Z0-9_]+)\}/g;
const TYPED_PARAM_FIELD = /^\$\{\{([a-zA-Z0-9_]+)\}\}$/;

/** Extract all ${PARAM_NAME} / ${{PARAM_NAME}} references from a serialized object */
export function extractParams(obj: unknown): string[] {
  const json = JSON.stringify(obj) ?? '';
  const names = Array.from(json.matchAll(PARAM_REF), m => m[1] || m[2]);
  return [...new Set(names)];
}

/** Replace every parameter reference in `text` whose name is in `values` (literal, no regex). */
function replaceRefs(text: string, values: Map<string, string>): string {
  return text.replace(PARAM_REF, (ref, typedName?: string, plainName?: string) => {
    const name = typedName || plainName || '';
    return values.has(name) ? (values.get(name) as string) : ref;
  });
}

/** Convert the value of a `${{NAME}}` field: JSON numbers and booleans are typed, anything else stays a string. */
function typedValue(value: string): string | number | boolean {
  const v = value.trim();
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/.test(v)) return Number(v);
  return value;
}

/**
 * Substitute template parameters in a parsed object (e.g. a template's VirtualMachine)
 * and return a deep copy. The input is not modified.
 *
 * Rules:
 * - Only string values and object keys are touched; `${NAME}` occurrences are replaced
 *   literally by the parameter value, so quotes, backslashes or `$&` in a value can never
 *   change the structure of the object.
 * - Values are always strings, except a field whose whole value is `${{NAME}}` (the
 *   OpenShift / virt-template convention for non-string parameters): if the value is a JSON
 *   number or `true`/`false` it is inserted with that type, otherwise as a string.
 * - The value of a parameter is `values[name]`, else its default `value`, else ''.
 * - References to names that are not declared parameters are left unchanged.
 */
export function processTemplateObject<T>(
  obj: T,
  params: Array<{ name: string; value?: string }>,
  values?: Record<string, string>
): T {
  const resolved = new Map(params.map(p => [p.name, values?.[p.name] || p.value || '']));
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const typed = node.match(TYPED_PARAM_FIELD);
      if (typed && resolved.has(typed[1])) return typedValue(resolved.get(typed[1]) as string);
      return replaceRefs(node, resolved);
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      Object.entries(node as Record<string, unknown>).forEach(([k, v]) => {
        out[replaceRefs(k, resolved)] = walk(v);
      });
      return out;
    }
    return node;
  };
  return walk(obj) as T;
}

/** Substitute ${PARAM} placeholders in a string with values from a map */
export function substituteParams(
  text: string,
  params: Array<{ name: string; value?: string; displayName?: string }>,
  values?: Record<string, string>
): string {
  const resolved = new Map(
    params.map(p => [p.name, values?.[p.name] || p.value || `<${p.displayName || p.name}>`])
  );
  return replaceRefs(text, resolved);
}

/**
 * Build the VirtualMachineTemplate object sent by the template wizard.
 *
 * A new template goes to the namespace of its VirtualMachine (or `default`). When editing
 * (`existing` set), the template keeps its own namespace and metadata (labels, annotations,
 * resourceVersion, ...) and the spec fields the wizard does not manage; only the name,
 * VM, parameters and message come from the wizard, and the VM's namespace is set to the
 * template's.
 */
export function buildTemplateResource(opts: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  existing?: { metadata?: Record<string, any>; spec?: Record<string, any> } | null;
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vmResource: Record<string, any>;
  parameters: Array<Record<string, unknown>>;
  message: string;
}) {
  const { existing, name, vmResource, parameters, message } = opts;
  // eslint-disable-next-line no-unused-vars
  const { managedFields, ...existingMeta } = existing?.metadata || {};
  // eslint-disable-next-line no-unused-vars
  const { message: oldMessage, ...existingSpec } = existing?.spec || {};
  const namespace = existing
    ? existingMeta.namespace || 'default'
    : vmResource.metadata?.namespace || 'default';
  return {
    apiVersion: 'template.kubevirt.io/v1alpha1',
    kind: 'VirtualMachineTemplate',
    metadata: { ...existingMeta, name, namespace },
    spec: {
      ...existingSpec,
      // When editing, the VM inside shows the template's namespace (it cannot move).
      virtualMachine: existing
        ? { ...vmResource, metadata: { ...vmResource.metadata, namespace } }
        : vmResource,
      parameters,
      ...(message.trim() ? { message: message.trim() } : {}),
    },
  };
}

/**
 * Where a VM created from a template goes: its own `metadata.namespace` after parameter
 * substitution, else the template's namespace. `parameters` lists the parameters that the
 * namespace comes from (the template lets the user choose it), empty when it is fixed.
 */
export function templateTargetNamespace(
  vm: unknown,
  params: Array<{ name: string; value?: string }>,
  values: Record<string, string>,
  templateNamespace: string
): { namespace: string; parameters: string[] } {
  const meta = (vm as { metadata?: { namespace?: unknown } } | null)?.metadata;
  const raw = typeof meta?.namespace === 'string' ? meta.namespace : '';
  const declared = new Set(params.map(p => p.name));
  const parameters = extractParams(raw).filter(n => declared.has(n));
  const namespace = raw ? processTemplateObject(raw, params, values).trim() : '';
  return { namespace: namespace || templateNamespace, parameters };
}
