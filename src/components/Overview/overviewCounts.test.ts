import { describe, expect, it } from 'vitest';
import { instancetypeCpus, totalVcpus, VMCpuLike, vmStatusBucket, vmVcpus } from './overviewCounts';

describe('vmStatusBucket', () => {
  it.each([
    'ErrorUnschedulable',
    'ErrImagePull',
    'ImagePullBackOff',
    'CrashLoopBackOff',
    'DataVolumeError',
    'ErrorPvcNotFound',
    'Unknown',
  ])('counts %s as an error', status => {
    expect(vmStatusBucket(status)).toBe('error');
  });

  it.each([
    ['Running', 'running'],
    ['Paused', 'paused'],
    ['Migrating', 'migrating'],
    ['Stopped', 'stopped'],
    ['Halted', 'stopped'],
    ['Starting', 'stopped'],
    [undefined, 'stopped'],
  ])('counts %s as %s', (status, bucket) => {
    expect(vmStatusBucket(status)).toBe(bucket);
  });
});

const vm = (spec: VMCpuLike['spec'], namespace = 'tenant-a'): VMCpuLike => ({
  metadata: { namespace },
  spec,
});
const domain = (d: object) => ({ template: { spec: { domain: d } } });

const instancetypes = instancetypeCpus(
  [{ metadata: { name: 'u1.large' }, spec: { cpu: { guest: 2 } } }],
  [{ metadata: { name: 'site-a-large', namespace: 'tenant-a' }, spec: { cpu: { guest: 8 } } }]
);

describe('vmVcpus', () => {
  it('multiplies the CPU topology', () => {
    expect(vmVcpus(vm(domain({ cpu: { cores: 2, sockets: 2, threads: 2 } })), instancetypes)).toBe(
      8
    );
    expect(vmVcpus(vm(domain({ cpu: { cores: 4 } })), instancetypes)).toBe(4);
  });

  it('uses the instancetype guest CPUs', () => {
    expect(vmVcpus(vm({ instancetype: { name: 'u1.large' } }), instancetypes)).toBe(2);
    expect(
      vmVcpus(
        vm({
          instancetype: { name: 'u1.large', kind: 'VirtualMachineClusterInstancetype' },
        }),
        instancetypes
      )
    ).toBe(2);
    expect(
      vmVcpus(
        vm({ instancetype: { name: 'site-a-large', kind: 'VirtualMachineInstancetype' } }),
        instancetypes
      )
    ).toBe(8);
  });

  it('is unknown when the instancetype could not be read', () => {
    expect(vmVcpus(vm({ instancetype: { name: 'missing' } }), instancetypes)).toBeNull();
    // Namespaced instancetype of another namespace
    expect(
      vmVcpus(
        vm({ instancetype: { name: 'site-a-large', kind: 'virtualmachineinstancetype' } }, 'b'),
        instancetypes
      )
    ).toBeNull();
    // Kind not listed (e.g. 403)
    expect(
      vmVcpus(vm({ instancetype: { name: 'u1.large' } }), instancetypeCpus(null, null))
    ).toBeNull();
  });

  it('follows KubeVirt without a CPU topology: limit, else request, else 1', () => {
    expect(vmVcpus(vm(domain({ resources: { limits: { cpu: '3' } } })), instancetypes)).toBe(3);
    expect(vmVcpus(vm(domain({ resources: { requests: { cpu: '1500m' } } })), instancetypes)).toBe(
      2
    );
    expect(vmVcpus(vm(domain({ cpu: { model: 'host-passthrough' } })), instancetypes)).toBe(1);
    expect(vmVcpus(vm(domain({})), instancetypes)).toBe(1);
  });
});

describe('totalVcpus', () => {
  it('sums the known VMs and counts the unknown ones apart', () => {
    expect(
      totalVcpus(
        [
          vm(domain({ cpu: { cores: 2 } })),
          vm({ instancetype: { name: 'u1.large' } }),
          vm({ instancetype: { name: 'missing' } }),
        ],
        instancetypes
      )
    ).toEqual({ vcpus: 4, unknown: 1 });
  });
});
