/**
 * Pure helpers for the NetworkAttachmentDefinition form: parsing spec.config, deciding which
 * parts of it the form can edit without losing data, and validating the result before save.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type KubeResourceBuilder = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Multus annotation that makes pods request a device plugin resource (SR-IOV VF, OVS bridge). */
export const RESOURCE_NAME_ANNOTATION = 'k8s.v1.cni.cncf.io/resourceName';

/** CNI plugin types the form has fields for. */
export const FORM_CNI_TYPES = [
  'bridge',
  'macvlan',
  'ipvlan',
  'vlan',
  'host-device',
  'sriov',
  'ovs',
  'ptp',
  'tap',
];

/** IPAM types the form has fields for ('none' = empty ipam object). */
export const FORM_IPAM_TYPES = ['host-local', 'dhcp', 'static'];

export interface ParsedNADConfig {
  /** Parsed config, or null when spec.config is not a JSON object. */
  config: KubeResourceBuilder | null;
  /** Set when the form cannot edit the config at all; it must then be left untouched. */
  unsupportedReason?: string;
  /** Set when the form can edit the plugin fields but not the IPAM section. */
  ipamUnsupportedReason?: string;
}

function isPlainObject(v: unknown): v is KubeResourceBuilder {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse spec.config and report which parts the form can represent. */
export function parseNADConfig(raw: unknown): ParsedNADConfig {
  if (raw === undefined || raw === null || raw === '') {
    return { config: {} };
  }
  let config: unknown;
  try {
    config = JSON.parse(String(raw));
  } catch {
    return { config: null, unsupportedReason: 'spec.config is not valid JSON' };
  }
  if (!isPlainObject(config)) {
    return { config: null, unsupportedReason: 'spec.config is not a JSON object' };
  }
  if (config.plugins !== undefined) {
    return {
      config,
      unsupportedReason: 'it is a plugin chain (conflist with a "plugins" list)',
    };
  }
  if (config.type !== undefined && !FORM_CNI_TYPES.includes(config.type)) {
    return {
      config,
      unsupportedReason: `the form does not support CNI type "${String(config.type)}"`,
    };
  }

  const ipam = config.ipam;
  let ipamUnsupportedReason: string | undefined;
  if (ipam !== undefined && !isPlainObject(ipam)) {
    ipamUnsupportedReason = 'ipam is not a JSON object';
  } else if (ipam && Object.keys(ipam).length > 0) {
    if (!FORM_IPAM_TYPES.includes(ipam.type)) {
      ipamUnsupportedReason = ipam.type
        ? `the form does not support IPAM type "${String(ipam.type)}"`
        : 'ipam has no type';
    } else if (ipam.type === 'host-local') {
      const rangesOk =
        ipam.ranges === undefined ||
        (Array.isArray(ipam.ranges) &&
          ipam.ranges.every(
            (set: unknown) => Array.isArray(set) && set.every(r => isPlainObject(r))
          ));
      if (ipam.subnet !== undefined || !rangesOk) {
        ipamUnsupportedReason = 'host-local uses the legacy "subnet" form or malformed "ranges"';
      }
    } else if (ipam.type === 'static') {
      const addrsOk =
        ipam.addresses === undefined ||
        (Array.isArray(ipam.addresses) && ipam.addresses.every(a => isPlainObject(a)));
      if (!addrsOk) {
        ipamUnsupportedReason = 'static IPAM has malformed "addresses"';
      }
    }
  }
  return { config, ipamUnsupportedReason };
}

// ─── Address validation ──────────────────────────────────────────────────────

export function isIPv4(s: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  return !!m && m.slice(1).every(o => Number(o) <= 255);
}

export function isIPv6(s: string): boolean {
  if (!/^[0-9a-fA-F:.]+$/.test(s) || !s.includes(':')) return false;
  let str = s;
  if (s.includes('.')) {
    const lastColon = s.lastIndexOf(':');
    if (!isIPv4(s.slice(lastColon + 1))) return false;
    // An embedded IPv4 address takes the place of the last two groups
    str = s.slice(0, lastColon + 1) + '0:0';
  }
  const halves = str.split('::');
  if (halves.length > 2) return false;
  const groups = (part: string) => (part === '' ? [] : part.split(':'));
  const all = halves.flatMap(groups);
  if (!all.every(g => /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
  return halves.length === 2 ? all.length <= 7 : all.length === 8;
}

export function isIP(s: string): boolean {
  return isIPv4(s) || isIPv6(s);
}

export function isCIDR(s: string): boolean {
  const parts = s.split('/');
  if (parts.length !== 2 || !/^\d{1,3}$/.test(parts[1])) return false;
  const prefix = Number(parts[1]);
  if (isIPv4(parts[0])) return prefix <= 32;
  if (isIPv6(parts[0])) return prefix <= 128;
  return false;
}

// ─── Validation ──────────────────────────────────────────────────────────────

function isIntInRange(v: unknown, min: number, max: number): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function checkIP(errors: string[], what: string, v: unknown) {
  const s = str(v);
  if (s && !isIP(s)) errors.push(`${what} "${s}" is not a valid IP address`);
}

function checkRoutes(errors: string[], routes: unknown) {
  if (!Array.isArray(routes)) return;
  routes.forEach((route: KubeResourceBuilder) => {
    const dst = str(route?.dst);
    if (!dst) {
      errors.push('IPAM: route destination is required (e.g. 0.0.0.0/0)');
    } else if (!isCIDR(dst)) {
      errors.push(`IPAM: route destination "${dst}" is not a valid CIDR`);
    }
    checkIP(errors, 'IPAM: route gateway', route?.gw);
  });
}

/** One ovs-cni trunk entry: a VLAN ID or a range. */
export type OvsTrunkEntry = { id: number } | { minID: number; maxID: number };

/**
 * ovs-cni's trunk list as text, e.g. [{id: 7}, {minID: 20, maxID: 25}] -> "7,20-25".
 * Returns null when the list has entries the text form cannot show.
 */
export function formatOvsTrunk(trunk: unknown): string | null {
  if (trunk === undefined) return '';
  if (!Array.isArray(trunk)) return null;
  const parts: string[] = [];
  for (const e of trunk) {
    const keys = isPlainObject(e) ? Object.keys(e).sort().join(',') : '';
    if (keys === 'id') parts.push(String(e.id));
    else if (keys === 'maxID,minID') parts.push(`${e.minID}-${e.maxID}`);
    else return null;
  }
  return parts.join(',');
}

/**
 * Parse trunk text ("7, 17, 20-25") into ovs-cni's trunk list. Blank = no trunk (undefined).
 * VLAN IDs are 1-4094; a range needs min <= max.
 */
export function parseOvsTrunk(text: string): { trunk?: OvsTrunkEntry[]; error?: string } {
  const items = text
    .split(',')
    .map(t => t.trim())
    .filter(Boolean);
  if (!items.length) return {};
  const trunk: OvsTrunkEntry[] = [];
  const vlan = (t: string) => (/^\d+$/.test(t) && +t >= 1 && +t <= 4094 ? +t : NaN);
  for (const item of items) {
    const range = item.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const [min, max] = [vlan(range[1]), vlan(range[2])];
      if (isNaN(min) || isNaN(max) || min > max) {
        return { error: `"${item}" is not a range of VLAN IDs from 1 to 4094 (low-high)` };
      }
      trunk.push({ minID: min, maxID: max });
    } else {
      const id = vlan(item);
      if (isNaN(id)) return { error: `"${item}" is not a VLAN ID from 1 to 4094` };
      trunk.push({ id });
    }
  }
  return { trunk };
}

function checkOvsTrunk(errors: string[], trunk: unknown) {
  if (trunk === undefined) return;
  const ok =
    Array.isArray(trunk) &&
    trunk.every(e =>
      isPlainObject(e) && 'id' in e
        ? isIntInRange(e.id, 1, 4094)
        : isPlainObject(e) &&
          isIntInRange(e.minID, 1, 4094) &&
          isIntInRange(e.maxID, 1, 4094) &&
          (e.minID as number) <= (e.maxID as number)
    );
  if (!ok) {
    errors.push('OVS: trunk VLANs must be VLAN IDs or ranges from 1 to 4094, e.g. 7,17,20-25');
  }
}

/**
 * Validate a NetworkAttachmentDefinition built by the form.
 * Returns a list of human-readable problems; an empty list means it can be saved.
 */
export function validateNAD(resource: KubeResourceBuilder): string[] {
  const errors: string[] = [];
  if (!resource?.metadata?.name) errors.push('Name is required');
  if (!resource?.metadata?.namespace) errors.push('Namespace is required');

  const { config, unsupportedReason, ipamUnsupportedReason } = parseNADConfig(
    resource?.spec?.config
  );
  if (!config) {
    errors.push(`Config: ${unsupportedReason}`);
    return errors;
  }
  // A config the form cannot represent is saved exactly as it is; it is not the form's to judge.
  if (unsupportedReason) return errors;

  switch (config.type) {
    case undefined:
      errors.push('Select a network type');
      break;
    case 'vlan':
      if (!str(config.master)) errors.push('VLAN: master interface is required');
      if (!isIntInRange(config.vlanId, 1, 4094)) {
        errors.push('VLAN: VLAN ID must be a whole number from 1 to 4094');
      }
      break;
    case 'bridge':
      if (config.vlan !== undefined && !isIntInRange(config.vlan, 0, 4094)) {
        errors.push('Bridge: VLAN tag must be a whole number from 0 to 4094');
      }
      break;
    case 'ovs':
      if (!str(config.bridge)) errors.push('OVS: bridge name is required');
      if (config.vlan !== undefined && !isIntInRange(config.vlan, 0, 4094)) {
        errors.push('OVS: VLAN tag must be a whole number from 0 to 4094');
      }
      checkOvsTrunk(errors, config.trunk);
      break;
    case 'sriov':
      if (!str(resource?.metadata?.annotations?.[RESOURCE_NAME_ANNOTATION])) {
        errors.push(
          `SR-IOV: resource name (${RESOURCE_NAME_ANNOTATION} annotation) is required, e.g. intel.com/sriov_netdevice`
        );
      }
      if (config.vlan !== undefined && !isIntInRange(config.vlan, 0, 4094)) {
        errors.push('SR-IOV: VLAN must be a whole number from 0 to 4094');
      }
      if (config.vlanQoS !== undefined && !isIntInRange(config.vlanQoS, 0, 7)) {
        errors.push('SR-IOV: VLAN QoS must be a whole number from 0 to 7');
      }
      break;
    case 'host-device':
      if (!config.device && !config.hwaddr && !config.kernelpath && !config.pciBusID) {
        errors.push(
          'Host Device: set at least one of device name, MAC address, kernel path or PCI bus ID'
        );
      }
      break;
  }

  if (ipamUnsupportedReason) return errors;
  const ipam = config.ipam || {};
  if (ipam.type === 'host-local') {
    const sets: KubeResourceBuilder[][] = ipam.ranges || [];
    if (sets.length === 0 || sets.every(set => set.length === 0)) {
      errors.push('IPAM: host-local needs at least one subnet');
    }
    sets.forEach(set =>
      set.forEach(range => {
        const subnet = str(range.subnet);
        if (!subnet) {
          errors.push('IPAM: subnet is required (e.g. 10.10.0.0/24)');
        } else if (!isCIDR(subnet)) {
          errors.push(`IPAM: subnet "${subnet}" is not a valid CIDR (e.g. 10.10.0.0/24)`);
        }
        checkIP(errors, 'IPAM: range start', range.rangeStart);
        checkIP(errors, 'IPAM: range end', range.rangeEnd);
        checkIP(errors, 'IPAM: gateway', range.gateway);
      })
    );
    checkRoutes(errors, ipam.routes);
  } else if (ipam.type === 'static') {
    const addresses: KubeResourceBuilder[] = ipam.addresses || [];
    if (addresses.length === 0) errors.push('IPAM: static needs at least one address');
    addresses.forEach(addr => {
      const address = str(addr.address);
      if (!address) {
        errors.push('IPAM: address is required (e.g. 10.10.0.5/24)');
      } else if (!isCIDR(address)) {
        errors.push(`IPAM: address "${address}" is not a valid CIDR (e.g. 10.10.0.5/24)`);
      }
      checkIP(errors, 'IPAM: gateway', addr.gateway);
    });
    checkRoutes(errors, ipam.routes);
  }
  return errors;
}

/**
 * Adapter for CreateResourceDialog's `validate`: true when valid, otherwise a message naming the
 * first problem (and how many more there are).
 */
export function validateNADForDialog(resource: KubeResourceBuilder): true | string {
  const errors = validateNAD(resource);
  if (errors.length === 0) return true;
  return errors.length === 1 ? errors[0] : `${errors[0]} (+${errors.length - 1} more)`;
}
