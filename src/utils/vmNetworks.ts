/**
 * VM network interfaces as the VM form shows and edits them.
 *
 * KubeVirt pairs `domain.devices.interfaces[]` and `networks[]` by name (not by position), and an
 * interface can carry much more than the form shows: binding plugins (`binding: {name}`, e.g.
 * OVS/vhost-user), SR-IOV, macvtap, PCI address, boot order, ports, DHCP options, state, ACPI index.
 * The form therefore edits the VM's own objects in place: it changes only the fields the user
 * touched and keeps everything else.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

/** Core bindings the form can set. Anything else is kept as it is and shown by name. */
export type EditableBinding = 'masquerade' | 'bridge' | 'passt';

/** Select value of a binding plugin (`binding: {name}`): "plugin:<name>". */
export const PLUGIN_PREFIX = 'plugin:';

export interface NetworkInterface {
  name: string;
  type: 'pod' | 'nad';
  /**
   * Editable core binding, 'plugin' for a network binding plugin (`pluginName`), or 'other' for
   * one the form cannot set (shown with `bindingLabel`).
   */
  binding: EditableBinding | 'plugin' | 'other';
  /** Human-readable binding, e.g. "bridge", "ovs (binding plugin)", "sriov". */
  bindingLabel: string;
  /** Name of the network binding plugin when `binding` is 'plugin' (e.g. "ovs"). */
  pluginName?: string;
  nadName?: string;
  model?: string;
  macAddress?: string;
  showAdvanced?: boolean;
  /** The VM's interface and network objects this entry was read from (undefined when added). */
  raw?: Obj;
  rawNetwork?: Obj;
}

/** Keys of an interface that select its binding (exactly one is set). */
const BINDING_KEYS = [
  'masquerade',
  'bridge',
  'passtBinding',
  // Core passt binding of older KubeVirt versions (now the passt binding plugin)
  'passt',
  'binding',
  'sriov',
  'macvtap',
  'slirp',
];
const EDITABLE_KEY: Record<EditableBinding, string> = {
  masquerade: 'masquerade',
  bridge: 'bridge',
  passt: 'passtBinding',
};

/** The binding of a KubeVirt interface object. */
export function detectBinding(iface: Obj | undefined): {
  binding: NetworkInterface['binding'];
  label: string;
  pluginName?: string;
} {
  if (!iface) return { binding: 'masquerade', label: 'masquerade' };
  if (iface.masquerade !== undefined) return { binding: 'masquerade', label: 'masquerade' };
  if (iface.bridge !== undefined) return { binding: 'bridge', label: 'bridge' };
  if (iface.passtBinding !== undefined) return { binding: 'passt', label: 'passt' };
  if (iface.binding?.name)
    return {
      binding: 'plugin',
      label: pluginLabel(iface.binding.name),
      pluginName: String(iface.binding.name),
    };
  if (iface.passt !== undefined) return { binding: 'other', label: 'passt (core binding)' };
  for (const key of ['sriov', 'macvtap', 'slirp']) {
    if (iface[key] !== undefined) return { binding: 'other', label: key };
  }
  // No binding key: KubeVirt defaults to bridge for pod networks in older versions; show as such
  return { binding: 'other', label: 'default' };
}

/** Label of a binding plugin, e.g. "ovs (binding plugin)". */
export function pluginLabel(name: string): string {
  return `${name} (binding plugin)`;
}

/** Select value of an entry's binding: the core binding, "plugin:<name>", or "other". */
export function bindingSelectValue(
  entry: Pick<NetworkInterface, 'binding' | 'pluginName'>
): string {
  return entry.binding === 'plugin' ? `${PLUGIN_PREFIX}${entry.pluginName}` : entry.binding;
}

/** Entry fields for a binding Select value (see bindingSelectValue). */
export function bindingFromSelectValue(
  value: string,
  current: Pick<NetworkInterface, 'binding' | 'bindingLabel' | 'pluginName'>
): Pick<NetworkInterface, 'binding' | 'bindingLabel' | 'pluginName'> {
  if (value.startsWith(PLUGIN_PREFIX)) {
    const pluginName = value.slice(PLUGIN_PREFIX.length);
    return { binding: 'plugin', bindingLabel: pluginLabel(pluginName), pluginName };
  }
  // 'other' is the VM's own binding the form cannot set: keep it as it is
  if (value === 'other') return { ...current };
  return { binding: value as EditableBinding, bindingLabel: value, pluginName: undefined };
}

/**
 * Binding plugins to offer for an entry: those registered in the KubeVirt CR, plus the entry's
 * own plugin when it is not registered (so the current value stays selectable).
 */
export function bindingPluginOptions(
  registered: string[],
  entry: Pick<NetworkInterface, 'binding' | 'pluginName'>
): string[] {
  const names = new Set(registered);
  if (entry.binding === 'plugin' && entry.pluginName) names.add(entry.pluginName);
  return [...names].sort();
}

/**
 * Read the VM's interfaces, each with the network of the same name. Each network is used once:
 * while a NIC is being renamed, two NICs can briefly share a name, and the second one must keep
 * its own network (the form writes interfaces and networks in the same order).
 */
export function readInterfaces(templateSpec: Obj | undefined): NetworkInterface[] {
  const interfaces: Obj[] = templateSpec?.domain?.devices?.interfaces || [];
  const networks: Obj[] = templateSpec?.networks || [];
  const taken = new Set<number>();
  return interfaces.map(iface => {
    const netIdx = networks.findIndex((n, i) => !taken.has(i) && n?.name === iface?.name);
    if (netIdx !== -1) taken.add(netIdx);
    const network = netIdx !== -1 ? networks[netIdx] : undefined;
    const { binding, label, pluginName } = detectBinding(iface);
    return {
      // The real name, even when empty (the form flags it), so the field can be cleared
      name: iface?.name ?? '',
      type: network?.pod ? 'pod' : 'nad',
      binding,
      bindingLabel: label,
      pluginName,
      nadName: network?.multus?.networkName,
      model: iface?.model,
      macAddress: iface?.macAddress,
      showAdvanced: false,
      raw: iface,
      rawNetwork: network,
    };
  });
}

/** The interface object for an entry: the VM's own object with only the edited fields changed. */
export function buildInterface(entry: NetworkInterface): Obj {
  const out: Obj = { ...(entry.raw || {}) };
  out.name = entry.name;
  if (entry.model) out.model = entry.model;
  else if (!entry.raw) out.model = 'virtio';
  if (entry.macAddress) out.macAddress = entry.macAddress;
  else delete out.macAddress;

  // Replace the binding only when the user picked a different one (or for a new entry)
  const current = detectBinding(entry.raw);
  const changed =
    !entry.raw ||
    (entry.binding !== 'other' &&
      (entry.binding !== current.binding ||
        (entry.binding === 'plugin' && entry.pluginName !== current.pluginName)));
  if (changed && entry.binding === 'plugin') {
    if (!entry.pluginName) return out;
    for (const key of BINDING_KEYS) delete out[key];
    out.binding = { name: entry.pluginName };
  } else if (changed && entry.binding !== 'other') {
    for (const key of BINDING_KEYS) delete out[key];
    out[EDITABLE_KEY[entry.binding]] = {};
    // Port forwarding exists only with masquerade/passt: KubeVirt rejects ports on a bridge
    if (entry.binding === 'bridge') delete out.ports;
  }
  return out;
}

/** The network object for an entry: the VM's own object with only the edited fields changed. */
export function buildNetwork(entry: NetworkInterface): Obj {
  const out: Obj = { ...(entry.rawNetwork || {}) };
  out.name = entry.name;
  if (entry.type === 'pod') {
    delete out.multus;
    out.pod = entry.rawNetwork?.pod || {};
  } else {
    delete out.pod;
    out.multus = { ...(entry.rawNetwork?.multus || {}), networkName: entry.nadName };
  }
  return out;
}

/**
 * Interfaces and networks for the edited entries. Networks of the VM that belong to no
 * interface in the form (which KubeVirt would reject anyway) are kept, unless their interface
 * was removed in the form.
 */
export function buildInterfacesAndNetworks(
  entries: NetworkInterface[],
  templateSpec: Obj | undefined
): { interfaces: Obj[]; networks: Obj[] } {
  const interfaces = entries.map(buildInterface);
  const networks = entries.map(buildNetwork);
  const formInterfaceNames = new Set(
    ((templateSpec?.domain?.devices?.interfaces || []) as Obj[]).map(i => i?.name)
  );
  const used = new Set(networks.map(n => n.name));
  for (const n of (templateSpec?.networks || []) as Obj[]) {
    if (!used.has(n?.name) && !formInterfaceNames.has(n?.name)) networks.push(n);
  }
  return { interfaces, networks };
}

/** The first "net-<n>" name no interface uses. */
export function nextInterfaceName(entries: { name: string }[]): string {
  const names = new Set(entries.map(e => e.name));
  let n = entries.length;
  while (names.has(`net-${n}`)) n++;
  return `net-${n}`;
}

/** Names used by more than one interface (KubeVirt rejects them). */
export function duplicateInterfaceNames(entries: { name: string }[]): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const e of entries) (seen.has(e.name) ? dup : seen).add(e.name);
  return dup;
}
