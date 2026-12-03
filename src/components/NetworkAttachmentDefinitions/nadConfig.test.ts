import { describe, expect, it } from 'vitest';
import {
  formatOvsTrunk,
  isCIDR,
  isIP,
  parseNADConfig,
  parseOvsTrunk,
  RESOURCE_NAME_ANNOTATION,
  validateNAD,
  validateNADForDialog,
} from './nadConfig';

/* eslint-disable @typescript-eslint/no-explicit-any */
function nad(config: any, annotations?: Record<string, string>) {
  return {
    apiVersion: 'k8s.cni.cncf.io/v1',
    kind: 'NetworkAttachmentDefinition',
    metadata: { name: 'networks', namespace: 'tenant-a', annotations },
    spec: { config: typeof config === 'string' ? config : JSON.stringify(config) },
  };
}

describe('address helpers', () => {
  it('accepts IPv4 and IPv6 CIDRs', () => {
    expect(isCIDR('10.10.0.0/24')).toBe(true);
    expect(isCIDR('fd00:10::/64')).toBe(true);
    expect(isCIDR('::ffff:10.0.0.0/120')).toBe(true);
  });

  it('rejects malformed CIDRs', () => {
    for (const bad of ['', '10.10.0.0', '10.10.0.0/33', '300.1.1.1/24', 'fd00::/129', 'a/24']) {
      expect(isCIDR(bad)).toBe(false);
    }
    expect(isCIDR('fd00::1::2/64')).toBe(false);
  });

  it('validates plain IPs', () => {
    expect(isIP('10.10.0.1')).toBe(true);
    expect(isIP('fd00::1')).toBe(true);
    expect(isIP('10.10.0')).toBe(false);
    expect(isIP('1:2:3:4:5:6:7:8:9')).toBe(false);
  });
});

describe('parseNADConfig', () => {
  it('treats a conflist as not representable', () => {
    const r = parseNADConfig(
      JSON.stringify({ cniVersion: '0.3.1', name: 'networks', plugins: [{ type: 'bridge' }] })
    );
    expect(r.unsupportedReason).toMatch(/plugin chain/);
  });

  it('treats invalid JSON and unknown types as not representable', () => {
    expect(parseNADConfig('{not json').unsupportedReason).toMatch(/not valid JSON/);
    expect(parseNADConfig('{"type":"kube-ovn"}').unsupportedReason).toMatch(/kube-ovn/);
  });

  it('flags only IPAM for whereabouts', () => {
    const r = parseNADConfig(
      JSON.stringify({ type: 'bridge', ipam: { type: 'whereabouts', range: '10.10.0.0/24' } })
    );
    expect(r.unsupportedReason).toBeUndefined();
    expect(r.ipamUnsupportedReason).toMatch(/whereabouts/);
  });

  it('accepts ovs and dual-stack host-local', () => {
    const r = parseNADConfig(
      JSON.stringify({
        type: 'ovs',
        bridge: 'br1',
        ipam: {
          type: 'host-local',
          ranges: [[{ subnet: '10.10.0.0/24' }], [{ subnet: 'fd00:10::/64' }]],
        },
      })
    );
    expect(r.unsupportedReason).toBeUndefined();
    expect(r.ipamUnsupportedReason).toBeUndefined();
  });
});

describe('validateNAD', () => {
  it('accepts a plain bridge', () => {
    expect(validateNAD(nad({ cniVersion: '0.3.1', type: 'bridge', bridge: 'br0' }))).toEqual([]);
    expect(validateNADForDialog(nad({ type: 'bridge', bridge: 'br0' }))).toBe(true);
  });

  it('requires master and a VLAN id for vlan', () => {
    const errors = validateNAD(nad({ type: 'vlan' }));
    expect(errors).toContain('VLAN: master interface is required');
    expect(errors.some(e => e.includes('VLAN ID'))).toBe(true);
  });

  it('rejects VLAN ids outside 1-4094', () => {
    for (const vlanId of [0, 4095, 5000, null]) {
      expect(validateNAD(nad({ type: 'vlan', master: 'eth0', vlanId }))).toEqual([
        'VLAN: VLAN ID must be a whole number from 1 to 4094',
      ]);
    }
    expect(validateNAD(nad({ type: 'vlan', master: 'eth0', vlanId: 4094 }))).toEqual([]);
  });

  it('requires a valid subnet for host-local IPAM, in every range set', () => {
    const base = { type: 'bridge', bridge: 'br0' };
    expect(
      validateNAD(nad({ ...base, ipam: { type: 'host-local', ranges: [[{ subnet: '' }]] } }))
    ).toEqual(['IPAM: subnet is required (e.g. 10.10.0.0/24)']);
    expect(
      validateNAD(
        nad({
          ...base,
          ipam: {
            type: 'host-local',
            ranges: [[{ subnet: '10.10.0.0/24' }], [{ subnet: 'fd00:10::/200' }]],
          },
        })
      )
    ).toEqual(['IPAM: subnet "fd00:10::/200" is not a valid CIDR (e.g. 10.10.0.0/24)']);
    expect(
      validateNAD(nad({ ...base, ipam: { type: 'static', addresses: [{ address: '10.0.0.5' }] } }))
    ).toEqual(['IPAM: address "10.0.0.5" is not a valid CIDR (e.g. 10.10.0.5/24)']);
  });

  it('requires the resourceName annotation for sriov', () => {
    const errors = validateNAD(nad({ type: 'sriov' }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(RESOURCE_NAME_ANNOTATION);
    expect(
      validateNAD(nad({ type: 'sriov' }, { [RESOURCE_NAME_ANNOTATION]: 'vendor.example/vf' }))
    ).toEqual([]);
  });

  it('requires a bridge for ovs and checks its VLAN', () => {
    expect(validateNAD(nad({ type: 'ovs' }))).toEqual(['OVS: bridge name is required']);
    expect(validateNAD(nad({ type: 'ovs', bridge: 'br1', vlan: 4095 }))).toEqual([
      'OVS: VLAN tag must be a whole number from 0 to 4094',
    ]);
  });

  it('does not judge configs the form cannot represent, but blocks invalid JSON', () => {
    expect(validateNAD(nad({ cniVersion: '0.3.1', plugins: [{ type: 'vlan' }] }))).toEqual([]);
    expect(validateNAD(nad('{not json'))).toEqual(['Config: spec.config is not valid JSON']);
  });

  it('summarises several problems for the dialog', () => {
    expect(validateNADForDialog(nad({ type: 'vlan' }))).toBe(
      'VLAN: master interface is required (+1 more)'
    );
  });
});

describe('OVS trunk', () => {
  it('formats and parses IDs and ranges', () => {
    const trunk = [{ id: 7 }, { id: 17 }, { minID: 20, maxID: 25 }];
    expect(formatOvsTrunk(trunk)).toBe('7,17,20-25');
    expect(parseOvsTrunk(' 7, 17 ,20 - 25 ')).toEqual({ trunk });
    expect(formatOvsTrunk([{ minID: 1, maxID: 4094 }])).toBe('1-4094');
    expect(formatOvsTrunk(undefined)).toBe('');
    expect(parseOvsTrunk('')).toEqual({});
  });

  it('refuses IDs out of 1-4094 and reversed ranges', () => {
    expect(parseOvsTrunk('0').error).toMatch(/not a VLAN ID/);
    expect(parseOvsTrunk('4095').error).toMatch(/not a VLAN ID/);
    expect(parseOvsTrunk('30-20').error).toMatch(/not a range/);
    expect(parseOvsTrunk('7,abc').error).toMatch(/"abc"/);
  });

  it('cannot show entries with other keys', () => {
    expect(formatOvsTrunk([{ id: 7, extra: 1 }])).toBeNull();
  });

  it('validateNAD checks the trunk list', () => {
    const ovs = (trunk: any) => nad({ cniVersion: '0.4.0', type: 'ovs', bridge: 'br1', trunk });
    expect(validateNAD(ovs([{ id: 7 }, { minID: 1, maxID: 4094 }]))).toEqual([]);
    expect(validateNAD(ovs('7,abc'))).toEqual([
      'OVS: trunk VLANs must be VLAN IDs or ranges from 1 to 4094, e.g. 7,17,20-25',
    ]);
    expect(validateNAD(ovs([{ minID: 30, maxID: 20 }]))).toHaveLength(1);
  });
});
