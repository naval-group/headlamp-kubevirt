import { describe, expect, it } from 'vitest';
import {
  getGuestMemory,
  hugepagesMemoryError,
  memoryLimitError,
  memoryRequestError,
  quantityToBytes,
  toFormMemory,
  vmMemoryError,
  withGuestMemory,
} from './vmMemory';

describe('quantityToBytes', () => {
  it('parses binary, decimal and plain quantities', () => {
    expect(quantityToBytes('4Gi')).toBe(4 * 2 ** 30);
    expect(quantityToBytes('4096Mi')).toBe(4 * 2 ** 30);
    expect(quantityToBytes('4G')).toBe(4e9);
    expect(quantityToBytes('1024')).toBe(1024);
  });
  it('returns null for invalid input', () => {
    expect(quantityToBytes('')).toBeNull();
    expect(quantityToBytes('four')).toBeNull();
    expect(quantityToBytes(undefined)).toBeNull();
  });
});

describe('getGuestMemory', () => {
  it('prefers memory.guest over resources', () => {
    expect(
      getGuestMemory({ memory: { guest: '16Gi' }, resources: { requests: { memory: '8Gi' } } })
    ).toBe('16Gi');
  });
  it('falls back to requests then limits for older VMs', () => {
    expect(getGuestMemory({ resources: { requests: { memory: '8Gi' } } })).toBe('8Gi');
    expect(getGuestMemory({ resources: { limits: { memory: '2Gi' } } })).toBe('2Gi');
  });
  it('returns undefined when nothing is set (no hard-coded default)', () => {
    expect(getGuestMemory({})).toBeUndefined();
    expect(getGuestMemory(undefined)).toBeUndefined();
  });
});

describe('toFormMemory', () => {
  it('uses GiB for whole GiB values and MiB otherwise', () => {
    expect(toFormMemory('16384Mi')).toEqual({ value: '16', unit: 'Gi' });
    expect(toFormMemory('1536Mi')).toEqual({ value: '1536', unit: 'Mi' });
    expect(toFormMemory('64Gi')).toEqual({ value: '64', unit: 'Gi' });
  });
  it('returns null for values not representable in MiB', () => {
    expect(toFormMemory('4G')).toBeNull();
    expect(toFormMemory(undefined)).toBeNull();
  });
});

describe('hugepagesMemoryError', () => {
  it('accepts whole multiples of the page size', () => {
    expect(hugepagesMemoryError('16Gi', '1Gi')).toBeNull();
    expect(hugepagesMemoryError('1536Mi', '2Mi')).toBeNull();
  });
  it('rejects memory below or not a multiple of the page size', () => {
    expect(hugepagesMemoryError('512Mi', '1Gi')).toMatch(/at least/);
    expect(hugepagesMemoryError('1536Mi', '1Gi')).toMatch(/multiple/);
  });
  it('ignores VMs without hugepages', () => {
    expect(hugepagesMemoryError('1536Mi', '')).toBeNull();
  });
});

describe('withGuestMemory', () => {
  it('sets memory.guest and moves a request and limit that matched it (hugepages VM)', () => {
    const domain = {
      memory: { guest: '16Gi', hugepages: { pageSize: '1Gi' } },
      resources: { requests: { memory: '16Gi', cpu: '4' }, limits: { memory: '16384Mi' } },
    };
    const next = withGuestMemory(domain, '8Gi');
    expect(next.memory).toEqual({ guest: '8Gi', hugepages: { pageSize: '1Gi' } });
    expect(next.resources).toEqual({
      requests: { memory: '8Gi', cpu: '4' },
      limits: { memory: '8Gi' },
    });
    expect(domain.memory.guest).toBe('16Gi'); // not mutated
    expect(domain.resources.limits.memory).toBe('16384Mi');
  });
  it('leaves a request and limit that differ from the guest memory alone', () => {
    const domain = {
      memory: { guest: '4Gi' },
      resources: { requests: { memory: '5Gi' }, limits: { memory: '6Gi' } },
    };
    expect(withGuestMemory(domain, '2Gi').resources).toEqual(domain.resources);
  });

  describe('older VMs sized by resources (no memory.guest)', () => {
    it('removes a request-only memory size', () => {
      const next = withGuestMemory({ resources: { requests: { memory: '2Gi' } } }, '4Gi');
      expect(next).toEqual({ memory: { guest: '4Gi' } });
    });
    it('removes the request and moves a limit equal to the old memory (keeps QoS)', () => {
      const next = withGuestMemory(
        {
          resources: { requests: { memory: '2Gi', cpu: '2' }, limits: { memory: '2Gi', cpu: '2' } },
        },
        '4Gi'
      );
      expect(next).toEqual({
        memory: { guest: '4Gi' },
        resources: { requests: { cpu: '2' }, limits: { memory: '4Gi', cpu: '2' } },
      });
    });
    it('moves a limit-only memory size', () => {
      const next = withGuestMemory({ resources: { limits: { memory: '2Gi' } } }, '4Gi');
      expect(next).toEqual({ memory: { guest: '4Gi' }, resources: { limits: { memory: '4Gi' } } });
    });
    it('keeps a limit that differs from the old memory, and reports a guest above it', () => {
      const next = withGuestMemory(
        { resources: { requests: { memory: '2Gi' }, limits: { memory: '3Gi' } } },
        '4Gi'
      );
      expect(next).toEqual({ memory: { guest: '4Gi' }, resources: { limits: { memory: '3Gi' } } });
      expect(vmMemoryError(next)).toBe(
        'Guest memory 4Gi is above the memory limit 3Gi (resources.limits.memory): ' +
          'the VM would be killed when the guest uses more than 3Gi. ' +
          'Lower the memory, or raise or remove the limit in the YAML.'
      );
    });
    it('keeps following a matching limit while the value is typed digit by digit', () => {
      const original = { resources: { requests: { memory: '2Gi' }, limits: { memory: '2Gi' } } };
      let domain: Parameters<typeof withGuestMemory>[0] = original;
      for (const v of ['1Gi', '16Gi']) domain = withGuestMemory(domain, v, original);
      expect(domain).toEqual({
        memory: { guest: '16Gi' },
        resources: { limits: { memory: '16Gi' } },
      });
      expect(vmMemoryError(domain)).toBeNull();
    });
    it('does not pick up a limit that an intermediate value matched (2 -> 3 -> 4 with arrows)', () => {
      const original = { resources: { requests: { memory: '2Gi' }, limits: { memory: '3Gi' } } };
      let domain: Parameters<typeof withGuestMemory>[0] = original;
      for (const v of ['3Gi', '4Gi']) domain = withGuestMemory(domain, v, original);
      expect(domain).toEqual({
        memory: { guest: '4Gi' },
        resources: { limits: { memory: '3Gi' } },
      });
      expect(vmMemoryError(domain)).toMatch(/Guest memory 4Gi is above the memory limit 3Gi/);
      // Back down to the limit: saves, limit unchanged
      domain = withGuestMemory(domain, '3Gi', original);
      expect(domain.resources).toEqual({ limits: { memory: '3Gi' } });
      expect(vmMemoryError(domain)).toBeNull();
    });
    it('does not add back a limit that was cleared after the form opened', () => {
      const original = { resources: { limits: { memory: '2Gi' } } };
      expect(withGuestMemory({}, '4Gi', original)).toEqual({ memory: { guest: '4Gi' } });
    });
  });

  it('removes guest (and an empty memory block) when cleared', () => {
    expect(withGuestMemory({ memory: { guest: '2Gi' } }, undefined)).toEqual({});
    expect(
      withGuestMemory({ memory: { guest: '2Gi', hugepages: { pageSize: '2Mi' } } }, undefined)
    ).toEqual({
      memory: { hugepages: { pageSize: '2Mi' } },
    });
  });
});

describe('memoryLimitError', () => {
  it('flags guest memory above the memory limit', () => {
    expect(
      memoryLimitError({ memory: { guest: '32Gi' }, resources: { limits: { memory: '16Gi' } } })
    ).toMatch(/Guest memory 32Gi is above the memory limit 16Gi/);
  });
  it('accepts guest memory within the limit or without a limit', () => {
    expect(
      memoryLimitError({ memory: { guest: '16Gi' }, resources: { limits: { memory: '16Gi' } } })
    ).toBeNull();
    expect(memoryLimitError({ memory: { guest: '64Gi' } })).toBeNull();
  });
});

describe('memoryRequestError', () => {
  it('flags a memory request above the limit', () => {
    expect(
      memoryRequestError({ resources: { requests: { memory: '5Gi' }, limits: { memory: '4Gi' } } })
    ).toMatch(/request 5Gi .* above the memory limit 4Gi/);
    expect(
      memoryRequestError({ resources: { requests: { memory: '4Gi' }, limits: { memory: '4Gi' } } })
    ).toBeNull();
  });
});

describe('vmMemoryError', () => {
  it('checks hugepages against the memory of older VMs sized by requests.memory', () => {
    expect(
      vmMemoryError({
        memory: { hugepages: { pageSize: '1Gi' } },
        resources: { requests: { memory: '1536Mi' } },
      })
    ).toMatch(/multiple of the hugepage size/);
  });
});
