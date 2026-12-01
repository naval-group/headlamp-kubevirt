import { describe, expect, it } from 'vitest';
import {
  buildInterfacesAndNetworks,
  detectBinding,
  NetworkInterface,
  readInterfaces,
} from './vmNetworks';

/** A VM like a virtual network appliance: OVS binding plugin NICs, extra fields, networks in another order. */
const applianceSpec = () => ({
  domain: {
    devices: {
      interfaces: [
        {
          name: 'nic0',
          binding: { name: 'ovs' },
          model: 'virtio',
          macAddress: '02:00:00:00:00:01',
          bootOrder: 2,
          pciAddress: '0000:81:00.1',
        },
        { name: 'nic1', binding: { name: 'ovs' }, model: 'virtio', acpiIndex: 3 },
        { name: 'mgmt', bridge: {}, model: 'e1000e', ports: [{ port: 22 }] },
      ],
    },
  },
  // Not in interface order: pairing must be by name
  networks: [
    { name: 'mgmt', multus: { networkName: 'networks/mgmt', default: false } },
    { name: 'nic1', multus: { networkName: 'networks/trunk-b' } },
    { name: 'nic0', multus: { networkName: 'networks/trunk-a' } },
  ],
});

describe('detectBinding', () => {
  it('recognises editable bindings and names the others', () => {
    expect(detectBinding({ masquerade: {} }).binding).toBe('masquerade');
    expect(detectBinding({ bridge: {} }).binding).toBe('bridge');
    expect(detectBinding({ passtBinding: {} }).binding).toBe('passt');
    expect(detectBinding({ binding: { name: 'ovs' } })).toEqual({
      binding: 'other',
      label: 'ovs (binding plugin)',
    });
    expect(detectBinding({ sriov: {} })).toEqual({ binding: 'other', label: 'sriov' });
  });
});

describe('readInterfaces', () => {
  it('pairs interfaces with networks by name, not position', () => {
    const entries = readInterfaces(applianceSpec());
    expect(entries.map(e => [e.name, e.nadName])).toEqual([
      ['nic0', 'networks/trunk-a'],
      ['nic1', 'networks/trunk-b'],
      ['mgmt', 'networks/mgmt'],
    ]);
    expect(entries[0].binding).toBe('other');
    expect(entries[0].bindingLabel).toBe('ovs (binding plugin)');
  });
});

describe('buildInterfacesAndNetworks', () => {
  it('changes nothing when nothing was edited', () => {
    const spec = applianceSpec();
    const { interfaces, networks } = buildInterfacesAndNetworks(readInterfaces(spec), spec);
    expect(interfaces).toEqual(spec.domain.devices.interfaces);
    // Same networks (the form writes them in interface order)
    expect(networks).toEqual([spec.networks[2], spec.networks[1], spec.networks[0]]);
  });

  it('editing one NIC keeps every other field of every NIC', () => {
    const spec = applianceSpec();
    const entries = readInterfaces(spec);
    entries[2] = { ...entries[2], nadName: 'networks/mgmt-2' }; // change mgmt's NAD only
    const { interfaces, networks } = buildInterfacesAndNetworks(entries, spec);

    expect(interfaces[0]).toEqual(spec.domain.devices.interfaces[0]); // ovs, bootOrder, pci kept
    expect(interfaces[1]).toEqual(spec.domain.devices.interfaces[1]);
    expect(interfaces[2]).toEqual(spec.domain.devices.interfaces[2]); // ports kept
    expect(networks.find(n => n.name === 'mgmt')).toEqual({
      name: 'mgmt',
      multus: { networkName: 'networks/mgmt-2', default: false },
    });
    expect(networks.find(n => n.name === 'nic0')?.multus.networkName).toBe('networks/trunk-a');
  });

  it('replaces the binding only when the user picks another one', () => {
    const spec = applianceSpec();
    const entries = readInterfaces(spec);
    entries[2] = { ...entries[2], binding: 'masquerade' };
    const { interfaces } = buildInterfacesAndNetworks(entries, spec);
    expect(interfaces[2]).toEqual({
      name: 'mgmt',
      masquerade: {},
      model: 'e1000e',
      ports: [{ port: 22 }],
    });
  });

  it('renames the interface and its network together', () => {
    const spec = applianceSpec();
    const entries = readInterfaces(spec);
    entries[1] = { ...entries[1], name: 'trunk' };
    const { interfaces, networks } = buildInterfacesAndNetworks(entries, spec);
    expect(interfaces[1]).toEqual({
      name: 'trunk',
      binding: { name: 'ovs' },
      model: 'virtio',
      acpiIndex: 3,
    });
    expect(networks.map(n => n.name).sort()).toEqual(['mgmt', 'nic0', 'trunk']);
  });

  it('removes a NIC together with its network, and adds new ones with defaults', () => {
    const spec = applianceSpec();
    const entries: NetworkInterface[] = readInterfaces(spec).filter(e => e.name !== 'nic1');
    entries.push({
      name: 'net-3',
      type: 'nad',
      binding: 'bridge',
      bindingLabel: 'bridge',
      nadName: 'networks/extra',
    });
    const { interfaces, networks } = buildInterfacesAndNetworks(entries, spec);
    expect(interfaces.map(i => i.name)).toEqual(['nic0', 'mgmt', 'net-3']);
    expect(interfaces[2]).toEqual({ name: 'net-3', model: 'virtio', bridge: {} });
    expect(networks.map(n => n.name)).toEqual(['nic0', 'mgmt', 'net-3']);
  });

  it('keeps a network that belongs to no interface', () => {
    const spec = applianceSpec();
    spec.networks.push({ name: 'orphan', multus: { networkName: 'networks/x' } });
    const { networks } = buildInterfacesAndNetworks(readInterfaces(spec), spec);
    expect(networks.some(n => n.name === 'orphan')).toBe(true);
  });
});
