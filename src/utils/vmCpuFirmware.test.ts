import { describe, expect, it } from 'vitest';
import {
  readFirmwareType,
  withCpuTopology,
  withEfiPersistent,
  withFirmwareType,
  withNestedVirtualization,
  withPreferenceVcpus,
  withSimpleVcpus,
} from './vmCpuFirmware';

const cpu = () => ({
  cores: 4,
  model: 'host-passthrough',
  dedicatedCpuPlacement: true,
  numa: { guestMappingPassthrough: {} },
  features: [{ name: 'pdpe1gb', policy: 'require' }],
});

describe('withCpuTopology', () => {
  it('changes the topology and keeps model, features, dedicated CPUs and NUMA', () => {
    expect(withCpuTopology(cpu(), { cores: 8 })).toEqual({ ...cpu(), cores: 8 });
    expect(withCpuTopology(cpu(), { cores: 2, sockets: 2, threads: 1 })).toEqual({
      ...cpu(),
      cores: 2,
      sockets: 2,
      threads: 1,
    });
  });
});

describe('withNestedVirtualization', () => {
  it('adds vmx and svm as optional (require on both is unschedulable) and keeps other features', () => {
    expect(withNestedVirtualization(cpu(), true).features).toEqual([
      { name: 'pdpe1gb', policy: 'require' },
      { name: 'vmx', policy: 'optional' },
      { name: 'svm', policy: 'optional' },
    ]);
  });
  it('removes only vmx and svm', () => {
    const on = withNestedVirtualization(cpu(), true);
    expect(withNestedVirtualization(on, false)).toEqual(cpu());
    expect(withNestedVirtualization({ cores: 1 }, false)).toEqual({ cores: 1 });
  });
});

describe('withFirmwareType', () => {
  const fw = () => ({ uuid: 'u-1', serial: 's-1', bootloader: { bios: {} } });
  it('keeps uuid and serial when switching to UEFI and back', () => {
    const uefi = withFirmwareType(fw(), 'uefi-secure');
    expect(uefi).toEqual({ uuid: 'u-1', serial: 's-1', bootloader: { efi: { secureBoot: true } } });
    expect(withFirmwareType(uefi, 'bios')).toEqual({ uuid: 'u-1', serial: 's-1' });
  });
  it('keeps persistent EFI when switching secure boot', () => {
    const fwEfi = { bootloader: { efi: { persistent: true, secureBoot: true } } };
    expect(withFirmwareType(fwEfi, 'uefi')).toEqual({
      bootloader: { efi: { persistent: true, secureBoot: false } },
    });
  });
  it('removes firmware when nothing is left', () => {
    expect(withFirmwareType({ bootloader: { efi: {} } }, 'bios')).toBeUndefined();
  });
});

describe('withEfiPersistent', () => {
  it('keeps uuid, serial and secure boot', () => {
    const fw = { uuid: 'u-1', serial: 's-1', bootloader: { efi: { secureBoot: true } } };
    expect(withEfiPersistent(fw, true)).toEqual({
      uuid: 'u-1',
      serial: 's-1',
      bootloader: { efi: { secureBoot: true, persistent: true } },
    });
  });
});

describe('withPreferenceVcpus', () => {
  it('uses sockets by default (KubeVirt default, windows.2k25), keeping other fields', () => {
    expect(withPreferenceVcpus({ cores: 2, model: 'host-model' }, 2, undefined)).toEqual({
      sockets: 2,
      model: 'host-model',
    });
    expect(withPreferenceVcpus({ cores: 2 }, 4, { preferredCPUTopology: 'sockets' })).toEqual({
      sockets: 4,
    });
  });

  it('follows cores, threads, any and spread (deprecated prefer* names too)', () => {
    expect(withPreferenceVcpus({ sockets: 2 }, 2, { preferredCPUTopology: 'cores' })).toEqual({
      cores: 2,
    });
    expect(withPreferenceVcpus({}, 2, { preferredCPUTopology: 'preferThreads' })).toEqual({
      threads: 2,
    });
    expect(withPreferenceVcpus({}, 4, { preferredCPUTopology: 'any' })).toEqual({
      cores: 4,
      sockets: 1,
      threads: 1,
    });
    expect(withPreferenceVcpus({}, 4, { preferredCPUTopology: 'spread' })).toEqual({
      sockets: 4,
      cores: 1,
      threads: 1,
    });
    expect(
      withPreferenceVcpus({}, 4, {
        preferredCPUTopology: 'spread',
        spreadOptions: { across: 'CoresThreads' },
      })
    ).toEqual({ cores: 4, threads: 1 });
  });

  it('raises maxSockets when sockets exceed it', () => {
    expect(withPreferenceVcpus({ sockets: 2, maxSockets: 4 }, 8, undefined)).toEqual({
      sockets: 8,
      maxSockets: 8,
    });
  });
});

describe('withSimpleVcpus', () => {
  it('sets cores and removes sockets and threads, keeping the other fields', () => {
    expect(withSimpleVcpus({ ...cpu(), sockets: 4, threads: 2 }, 4)).toEqual({
      ...cpu(),
      cores: 4,
    });
  });
});

describe('readFirmwareType', () => {
  it('reads BIOS, UEFI and UEFI with Secure Boot (the KubeVirt default for EFI)', () => {
    expect(readFirmwareType(undefined)).toBe('bios');
    expect(readFirmwareType({ uuid: 'x' })).toBe('bios');
    expect(readFirmwareType({ bootloader: { bios: {} } })).toBe('bios');
    expect(readFirmwareType({ bootloader: { efi: {} } })).toBe('uefi-secure');
    expect(readFirmwareType({ bootloader: { efi: { secureBoot: true } } })).toBe('uefi-secure');
    expect(readFirmwareType({ bootloader: { efi: { secureBoot: false } } })).toBe('uefi');
  });
});

describe('withSimpleVcpus with a sockets layout (CPU hotplug)', () => {
  it('scales sockets and keeps maxSockets', () => {
    expect(withSimpleVcpus({ sockets: 4, maxSockets: 16 }, 6)).toEqual({
      sockets: 6,
      maxSockets: 16,
    });
    // Without maxSockets it is not a hotplug layout: cores, as guests may use only 1-2 sockets
    expect(withSimpleVcpus({ sockets: 1, cores: 1, threads: 1, model: 'x' }, 8)).toEqual({
      cores: 8,
      model: 'x',
    });
  });
});

describe('withSimpleVcpus with hotplug limits', () => {
  it('uses cores when a socket has several cores, and raises maxSockets when needed', () => {
    expect(withSimpleVcpus({ cores: 2, sockets: 1, maxSockets: 4 }, 4)).toEqual({
      cores: 4,
      maxSockets: 4,
    });
    expect(withSimpleVcpus({ sockets: 2, maxSockets: 4 }, 6)).toEqual({
      sockets: 6,
      maxSockets: 6,
    });
  });
});

describe('withCpuTopology and maxSockets', () => {
  it('raises maxSockets when sockets go above it', () => {
    expect(
      withCpuTopology({ cores: 1, sockets: 2, threads: 1, maxSockets: 4 }, { sockets: 8 })
    ).toEqual({
      cores: 1,
      sockets: 8,
      threads: 1,
      maxSockets: 8,
    });
  });
});
