import { describe, expect, it } from 'vitest';
import {
  bindingFromSelectValue,
  bindingPluginOptions,
  bindingSelectValue,
  buildInterfacesAndNetworks,
  detectBinding,
  duplicateInterfaceNames,
  NetworkInterface,
  nextInterfaceName,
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
      binding: 'plugin',
      label: 'ovs (binding plugin)',
      pluginName: 'ovs',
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
    expect(entries[0].binding).toBe('plugin');
    expect(entries[0].pluginName).toBe('ovs');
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

describe('interface names', () => {
  it('two NICs briefly sharing a name while renaming keep their own networks', () => {
    const spec = {
      domain: {
        devices: {
          interfaces: [
            { name: 'net-1', masquerade: {} },
            { name: 'net-1', bridge: {} },
          ],
        },
      },
      networks: [
        { name: 'net-1', pod: {} },
        { name: 'net-1', multus: { networkName: 'vlan10' } },
      ],
    };
    const read = readInterfaces(spec);
    expect(read[1].type).toBe('nad');
    expect(read[1].nadName).toBe('vlan10');
    // Finishing the rename keeps the NAD
    read[1] = { ...read[1], name: 'net-11' };
    expect(buildInterfacesAndNetworks(read, spec).networks).toEqual([
      { name: 'net-1', pod: {} },
      { name: 'net-11', multus: { networkName: 'vlan10' } },
    ]);
  });
  it('new NICs get an unused name, and duplicates are reported', () => {
    expect(nextInterfaceName([{ name: 'net-1' }])).toBe('net-2');
    expect(nextInterfaceName([{ name: 'a' }, { name: 'net-2' }])).toBe('net-3');
    expect([...duplicateInterfaceNames([{ name: 'a' }, { name: 'b' }, { name: 'a' }])]).toEqual([
      'a',
    ]);
  });
  it('changing the binding of a core passt NIC removes passt', () => {
    const spec = {
      domain: { devices: { interfaces: [{ name: 'default', passt: {} }] } },
      networks: [{ name: 'default', pod: {} }],
    };
    const read = readInterfaces(spec);
    expect(read[0].bindingLabel).toBe('passt (core binding)');
    read[0] = { ...read[0], binding: 'masquerade' };
    expect(buildInterfacesAndNetworks(read, spec).interfaces).toEqual([
      { name: 'default', masquerade: {} },
    ]);
  });
});

describe('empty interface name', () => {
  it('is read as empty, so the field can be cleared and retyped', () => {
    const spec = {
      domain: { devices: { interfaces: [{ name: '', masquerade: {} }] } },
      networks: [{ name: '', pod: {} }],
    };
    expect(readInterfaces(spec)[0].name).toBe('');
  });
});

describe('switching to bridge', () => {
  it('drops masquerade port forwarding, which KubeVirt rejects on a bridge', () => {
    const spec = {
      domain: {
        devices: { interfaces: [{ name: 'default', masquerade: {}, ports: [{ port: 22 }] }] },
      },
      networks: [{ name: 'default', pod: {} }],
    };
    const read = readInterfaces(spec);
    read[0] = { ...read[0], binding: 'bridge' };
    expect(buildInterfacesAndNetworks(read, spec).interfaces).toEqual([
      { name: 'default', bridge: {} },
    ]);
    // Unchanged binding keeps the ports
    expect(buildInterfacesAndNetworks(readInterfaces(spec), spec).interfaces[0].ports).toEqual([
      { port: 22 },
    ]);
  });
});

describe('binding plugins', () => {
  const nadSpec = (iface: Record<string, unknown>) => ({
    domain: { devices: { interfaces: [{ name: 'nic0', model: 'virtio', ...iface }] } },
    networks: [{ name: 'nic0', multus: { networkName: 'networks/mgmt' } }],
  });

  it('a new NIC can use a binding plugin', () => {
    const entry: NetworkInterface = {
      name: 'nic0',
      type: 'nad',
      nadName: 'networks/mgmt',
      ...bindingFromSelectValue('plugin:ovs', {
        binding: 'bridge',
        bindingLabel: 'bridge',
      }),
    };
    expect(entry.binding).toBe('plugin');
    const { interfaces, networks } = buildInterfacesAndNetworks([entry], undefined);
    expect(interfaces).toEqual([{ name: 'nic0', model: 'virtio', binding: { name: 'ovs' } }]);
    expect(networks).toEqual([{ name: 'nic0', multus: { networkName: 'networks/mgmt' } }]);
  });

  it('switching a bridge NIC to a plugin removes the bridge binding and keeps other fields', () => {
    const spec = nadSpec({ bridge: {}, macAddress: '02:00:00:00:00:09', bootOrder: 1 });
    const read = readInterfaces(spec);
    read[0] = { ...read[0], ...bindingFromSelectValue('plugin:ovs', read[0]) };
    expect(buildInterfacesAndNetworks(read, spec).interfaces).toEqual([
      {
        name: 'nic0',
        model: 'virtio',
        macAddress: '02:00:00:00:00:09',
        bootOrder: 1,
        binding: { name: 'ovs' },
      },
    ]);
  });

  it('switching from one plugin to another, and back to bridge', () => {
    const spec = nadSpec({ binding: { name: 'ovs' } });
    const read = readInterfaces(spec);
    const toVhost = { ...read[0], ...bindingFromSelectValue('plugin:vhostuser', read[0]) };
    expect(buildInterfacesAndNetworks([toVhost], spec).interfaces[0].binding).toEqual({
      name: 'vhostuser',
    });
    const toBridge = { ...read[0], ...bindingFromSelectValue('bridge', read[0]) };
    const built = buildInterfacesAndNetworks([toBridge], spec).interfaces[0];
    expect(built.bridge).toEqual({});
    expect(built.binding).toBeUndefined();
  });

  it('keeps a plugin binding untouched when only the MAC changes', () => {
    const spec = nadSpec({ binding: { name: 'ovs' } });
    const read = readInterfaces(spec);
    read[0] = { ...read[0], macAddress: '02:00:00:00:00:0a' };
    expect(buildInterfacesAndNetworks(read, spec).interfaces[0]).toEqual({
      name: 'nic0',
      model: 'virtio',
      binding: { name: 'ovs' },
      macAddress: '02:00:00:00:00:0a',
    });
  });

  it('select values round-trip, and other bindings are kept as they are', () => {
    expect(bindingSelectValue({ binding: 'plugin', pluginName: 'ovs' })).toBe('plugin:ovs');
    expect(bindingSelectValue({ binding: 'bridge' })).toBe('bridge');
    const sriov = { binding: 'other' as const, bindingLabel: 'sriov' };
    expect(bindingFromSelectValue('other', sriov)).toEqual(sriov);
    expect(bindingFromSelectValue('masquerade', sriov)).toEqual({
      binding: 'masquerade',
      bindingLabel: 'masquerade',
      pluginName: undefined,
    });
  });

  it('offers the registered plugins plus the NIC own plugin', () => {
    expect(bindingPluginOptions(['vhostuser', 'ovs'], { binding: 'bridge' })).toEqual([
      'ovs',
      'vhostuser',
    ]);
    expect(bindingPluginOptions([], { binding: 'plugin', pluginName: 'custom' })).toEqual([
      'custom',
    ]);
  });
});
