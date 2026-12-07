import { describe, expect, it } from 'vitest';
import { getVCpuCount, memoryUsed } from './vmMetrics';

describe('getVCpuCount', () => {
  it('uses the VMI status topology first', () => {
    expect(
      getVCpuCount(
        { status: { currentCPUTopology: { sockets: 2, cores: 2, threads: 1 } } },
        { spec: { template: { spec: { domain: { cpu: { cores: 1 } } } } } }
      )
    ).toBe(4);
  });

  it('uses the VMI spec (instancetype already expanded)', () => {
    expect(
      getVCpuCount(
        { spec: { domain: { cpu: { sockets: 4, cores: 1, threads: 1 } } } },
        {
          spec: { instancetype: { name: 'u1.xlarge' }, template: { spec: { domain: {} } } },
        }
      )
    ).toBe(4);
  });

  it('falls back to the VM template topology', () => {
    expect(
      getVCpuCount(null, { spec: { template: { spec: { domain: { cpu: { cores: 3 } } } } } })
    ).toBe(3);
  });

  it('returns unknown for an instancetype VM without VMI data', () => {
    expect(
      getVCpuCount(null, {
        spec: { instancetype: { name: 'u1.xlarge' }, template: { spec: { domain: {} } } },
      })
    ).toBeNull();
    expect(getVCpuCount(null, null)).toBeNull();
  });

  it('uses the KubeVirt default of 1 for a plain VM without topology', () => {
    expect(getVCpuCount(null, { spec: { template: { spec: { domain: {} } } } })).toBe(1);
  });
});

describe('memoryUsed', () => {
  it('is total minus usable', () => {
    expect(memoryUsed(4, 1.5)).toBe(2.5);
  });

  it('is unknown (not 100%) when usable bytes are missing', () => {
    expect(memoryUsed(4, undefined)).toBeNull();
    expect(memoryUsed(4, NaN)).toBeNull();
  });
});
