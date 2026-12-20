import { VMCPUTopology } from '../types';

type VMLike = {
  spec?: {
    instancetype?: unknown;
    template?: { spec?: { domain?: { cpu?: VMCPUTopology } } };
  };
} | null;

type VMILike = {
  spec?: { domain?: { cpu?: VMCPUTopology } };
  status?: { currentCPUTopology?: VMCPUTopology };
} | null;

function topologyCount(cpu?: VMCPUTopology): number | null {
  if (!cpu || (!cpu.sockets && !cpu.cores && !cpu.threads)) return null;
  return (cpu.sockets || 1) * (cpu.cores || 1) * (cpu.threads || 1);
}

/**
 * Number of vCPUs of a VM, or null when it cannot be determined.
 *
 * Prefers the running VMI (status topology, then the VMI spec, which already
 * has the instancetype expanded). Falls back to the VM template. A VM without
 * an explicit topology and without an instancetype has KubeVirt's default of 1.
 */
export function getVCpuCount(vmi?: VMILike, vm?: VMLike): number | null {
  const fromVmi =
    topologyCount(vmi?.status?.currentCPUTopology) ?? topologyCount(vmi?.spec?.domain?.cpu);
  if (fromVmi) return fromVmi;
  const fromVm = topologyCount(vm?.spec?.template?.spec?.domain?.cpu);
  if (fromVm) return fromVm;
  if (vm?.spec && !vm.spec.instancetype) return 1;
  return null;
}

/**
 * Guest memory in use: total minus guest-usable memory. Null (unknown) when the
 * usable value is missing, e.g. no guest agent / balloon stats.
 */
export function memoryUsed(total: number, usable: number | undefined): number | null {
  if (usable === undefined || Number.isNaN(usable) || Number.isNaN(total)) return null;
  return Math.max(0, total - usable);
}
