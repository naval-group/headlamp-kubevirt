/**
 * VM counts for the Overview: status buckets and the vCPU total of "Total allocated resources".
 */

export type VMStatusBucket = 'running' | 'stopped' | 'error' | 'migrating' | 'paused';

/** KubeVirt printableStatus values (lower case) of a VM that failed or cannot start. */
const ERROR_STATUSES = new Set([
  'crashloopbackoff',
  'errimagepull',
  'imagepullbackoff',
  'errorunschedulable',
  'errorpvcnotfound',
  'datavolumeerror',
  'unknown',
]);

/** Overview status bucket of a VM's printableStatus. Transitional states count as stopped. */
export function vmStatusBucket(printableStatus?: string): VMStatusBucket {
  const status = printableStatus?.toLowerCase();
  if (status === 'running') return 'running';
  if (status === 'paused') return 'paused';
  if (status === 'migrating') return 'migrating';
  if (
    status &&
    (ERROR_STATUSES.has(status) || status.includes('error') || status.includes('failed'))
  ) {
    return 'error';
  }
  return 'stopped';
}

interface CpuQuantities {
  cpu?: string | number;
}

export interface VMCpuLike {
  metadata?: { namespace?: string };
  spec?: {
    instancetype?: { name?: string; kind?: string };
    template?: {
      spec?: {
        domain?: {
          cpu?: { cores?: number; sockets?: number; threads?: number };
          resources?: { requests?: CpuQuantities; limits?: CpuQuantities };
        };
      };
    };
  };
}

export interface InstancetypeLike {
  metadata?: { name?: string; namespace?: string };
  spec?: { cpu?: { guest?: number } };
}

/**
 * vCPUs (spec.cpu.guest) of the instancetypes that could be listed: cluster ones by name,
 * namespaced ones by "namespace/name". null: that kind could not be listed (yet).
 */
export interface InstancetypeCpus {
  cluster: Map<string, number> | null;
  namespaced: Map<string, number> | null;
}

export function instancetypeCpus(
  cluster: InstancetypeLike[] | null,
  namespaced: InstancetypeLike[] | null
): InstancetypeCpus {
  const index = (items: InstancetypeLike[] | null, withNamespace: boolean) => {
    if (!items) return null;
    const map = new Map<string, number>();
    for (const it of items) {
      const name = it.metadata?.name;
      const guest = it.spec?.cpu?.guest;
      if (!name || !guest) continue;
      map.set(withNamespace ? `${it.metadata?.namespace}/${name}` : name, guest);
    }
    return map;
  };
  return { cluster: index(cluster, false), namespaced: index(namespaced, true) };
}

/** Whether a VM's instancetype reference is to a namespaced VirtualMachineInstancetype. */
export function isNamespacedInstancetype(kind?: string): boolean {
  return !!kind && kind.toLowerCase().startsWith('virtualmachineinstancetype');
}

/** CPU quantity ("2", "500m", 1.5) in cores, or null if invalid. */
function cpuCores(q: string | number | undefined): number | null {
  if (q === undefined) return null;
  const m = String(q)
    .trim()
    .match(/^([0-9]+(?:\.[0-9]+)?)(m?)$/);
  if (!m) return null;
  return parseFloat(m[1]) / (m[2] ? 1000 : 1);
}

/**
 * vCPUs of a VM as KubeVirt assigns them, or null when unknown (its instancetype could not be
 * read). With an instancetype, that is the instancetype's spec.cpu.guest (a preference only shapes
 * the topology). Without one: sockets * cores * threads; with no topology set, KubeVirt uses the
 * CPU limit, else the CPU request (rounded up), else 1 vCPU.
 */
export function vmVcpus(vm: VMCpuLike, instancetypes: InstancetypeCpus): number | null {
  const instancetype = vm.spec?.instancetype;
  if (instancetype) {
    const name = instancetype.name;
    if (!name) return null; // inferFromVolume not resolved yet
    const guest = isNamespacedInstancetype(instancetype.kind)
      ? instancetypes.namespaced?.get(`${vm.metadata?.namespace}/${name}`)
      : instancetypes.cluster?.get(name);
    return guest ?? null;
  }

  const domain = vm.spec?.template?.spec?.domain;
  const cpu = domain?.cpu;
  if (cpu && (cpu.cores || cpu.sockets || cpu.threads)) {
    return (cpu.cores || 1) * (cpu.sockets || 1) * (cpu.threads || 1);
  }
  const cores =
    cpuCores(domain?.resources?.limits?.cpu) ?? cpuCores(domain?.resources?.requests?.cpu);
  return cores ? Math.ceil(cores) : 1;
}

/** vCPU total of the VMs whose CPU is known, and the number of VMs whose CPU is not. */
export function totalVcpus(
  vms: VMCpuLike[],
  instancetypes: InstancetypeCpus
): { vcpus: number; unknown: number } {
  let vcpus = 0;
  let unknown = 0;
  for (const vm of vms) {
    const n = vmVcpus(vm, instancetypes);
    if (n === null) unknown++;
    else vcpus += n;
  }
  return { vcpus, unknown };
}
