/**
 * Guest memory helpers.
 *
 * KubeVirt sizes the guest from `spec.domain.memory.guest`. `resources.requests/limits.memory`
 * only size the virt-launcher pod; KubeVirt fills them in from the guest memory (plus overhead)
 * when they are not set. With hugepages, the pod gets hugepages equal to the smaller of guest and
 * requests.memory, and any requests.memory above the guest is added as ordinary pod memory.
 *
 * The forms therefore read and write `memory.guest`. Older VMs that only set
 * `resources.requests.memory` (or limits) are read from there, and saving writes `memory.guest`
 * (see `withGuestMemory` for what happens to their requests and limits).
 */

import { parseQuantity } from './quantity';

export type MemoryUnit = 'Mi' | 'Gi';

const MI = 2 ** 20;
const GI = 2 ** 30;

interface DomainMemorySpec {
  memory?: { guest?: string; hugepages?: { pageSize?: string } };
  resources?: { requests?: { memory?: string }; limits?: { memory?: string } };
}

/** The memory the guest sees: memory.guest, else requests.memory, else limits.memory. */
export function getGuestMemory(domain: DomainMemorySpec | undefined): string | undefined {
  return (
    domain?.memory?.guest ||
    domain?.resources?.requests?.memory ||
    domain?.resources?.limits?.memory ||
    undefined
  );
}

/**
 * Split a quantity into a value + unit for the form (GiB if a whole number of GiB, else MiB).
 * Returns null when it cannot be shown exactly in MiB/GiB.
 */
export function toFormMemory(
  quantity: string | undefined | null
): { value: string; unit: MemoryUnit } | null {
  const bytes = parseQuantity(quantity);
  if (bytes === null || bytes <= 0) return null;
  if (bytes % GI === 0) return { value: String(bytes / GI), unit: 'Gi' };
  if (bytes % MI === 0) return { value: String(bytes / MI), unit: 'Mi' };
  return null;
}

/**
 * Validation message when the guest memory does not fit the hugepage size
 * (KubeVirt rejects memory smaller than, or not a multiple of, the page size).
 */
export function hugepagesMemoryError(
  guest: string | undefined,
  pageSize: string | undefined
): string | null {
  if (!guest || !pageSize) return null;
  const mem = parseQuantity(guest);
  const page = parseQuantity(pageSize);
  if (mem === null || page === null || page === 0) return null;
  if (mem < page) return `Memory must be at least the hugepage size (${pageSize})`;
  if (mem % page !== 0) return `Memory must be a multiple of the hugepage size (${pageSize})`;
  return null;
}

/**
 * Validation message when memory.guest is above resources.limits.memory. KubeVirt accepts the
 * VM, but the guest is OOM-killed once it uses more than the limit. The form only moves a limit
 * that matched the guest memory, so any other limit has to be raised or removed in the YAML.
 */
export function memoryLimitError(domain: DomainMemorySpec | undefined): string | null {
  const guest = domain?.memory?.guest;
  const guestBytes = parseQuantity(guest);
  const limit = domain?.resources?.limits?.memory;
  const limitBytes = parseQuantity(limit);
  if (guestBytes === null || limitBytes === null || guestBytes <= limitBytes) return null;
  return (
    `Guest memory ${guest} is above the memory limit ${limit} (resources.limits.memory): ` +
    `the VM would be killed when the guest uses more than ${limit}. ` +
    `Lower the memory, or raise or remove the limit in the YAML.`
  );
}

/** Validation message when the memory request is above the memory limit (Kubernetes rejects it). */
export function memoryRequestError(domain: DomainMemorySpec | undefined): string | null {
  const request = domain?.resources?.requests?.memory;
  const limit = domain?.resources?.limits?.memory;
  const requestBytes = parseQuantity(request);
  const limitBytes = parseQuantity(limit);
  if (requestBytes === null || limitBytes === null || requestBytes <= limitBytes) return null;
  return (
    `The memory request ${request} (resources.requests.memory) is above the memory limit ` +
    `${limit} (resources.limits.memory). Change them in the YAML.`
  );
}

/** Why the VM's memory settings cannot be saved, or null when they can. */
export function vmMemoryError(domain: DomainMemorySpec | undefined): string | null {
  return (
    hugepagesMemoryError(getGuestMemory(domain), domain?.memory?.hugepages?.pageSize) ||
    memoryLimitError(domain) ||
    memoryRequestError(domain)
  );
}

function sameQuantity(a: string | undefined, b: string | undefined): boolean {
  const x = parseQuantity(a);
  return x !== null && x === parseQuantity(b);
}

/**
 * Return a copy of `domain` with `memory.guest` set (or removed when `guest` is empty).
 * Other memory settings (hugepages, maxGuest) are left as they are.
 *
 * When setting a value, the memory request and limit are decided from `original`, the domain as
 * it was when editing started (defaults to `domain`). Deciding from the half-edited value would
 * let an intermediate value (e.g. 2Gi -> 3Gi -> 4Gi with the arrow keys) match a limit by
 * chance and carry it along.
 * - an older VM sized by `resources.requests.memory` (no `memory.guest`) has that request
 *   removed, as `memory.guest` now sizes the guest and KubeVirt derives the request from it;
 * - otherwise a `resources.requests.memory` equal to the original guest memory follows it;
 * - a `resources.limits.memory` equal to the original guest memory follows it, so the VM keeps
 *   its QoS class (dedicated CPU placement needs Guaranteed);
 * - any other request or limit keeps its original value (`vmMemoryError` reports a guest above
 *   the limit).
 * A request or limit no longer present in `domain` (e.g. resources cleared) is not added back.
 */
export function withGuestMemory<T extends DomainMemorySpec>(
  domain: T,
  guest: string | undefined,
  original: DomainMemorySpec | undefined = domain
): T {
  const memory = { ...(domain?.memory || {}) };
  if (guest) memory.guest = guest;
  else delete memory.guest;
  const next = { ...domain, memory } as T;
  if (Object.keys(memory).length === 0) delete next.memory;
  if (!guest || !domain?.resources) return next;

  const base = original || domain;
  const baseGuest = getGuestMemory(base);
  const baseRequest = base.resources?.requests?.memory;
  const baseLimit = base.resources?.limits?.memory;
  const requests = { ...(domain.resources.requests || {}) };
  const limits = { ...(domain.resources.limits || {}) };

  if (!base.memory?.guest) delete requests.memory;
  else if (requests.memory !== undefined && baseRequest !== undefined) {
    requests.memory = sameQuantity(baseRequest, baseGuest) ? guest : baseRequest;
  }
  if (limits.memory !== undefined && baseLimit !== undefined) {
    limits.memory = sameQuantity(baseLimit, baseGuest) ? guest : baseLimit;
  }

  const resources: NonNullable<DomainMemorySpec['resources']> = { ...domain.resources };
  if (Object.keys(requests).length) resources.requests = requests;
  else delete resources.requests;
  if (Object.keys(limits).length) resources.limits = limits;
  else delete resources.limits;
  next.resources = resources;
  if (Object.keys(resources).length === 0) delete next.resources;
  return next;
}

/**
 * Total guest memory of VMs in bytes, for the Overview "Total allocated resources" card. Uses the
 * same rule as the forms (memory.guest, else requests or limits), so older VMs sized only by
 * requests.memory are counted, and decimal units are read as such (4G is 4e9 bytes, not 4 GiB).
 */
export function totalGuestMemory(domains: Array<DomainMemorySpec | undefined>): number {
  let total = 0;
  for (const domain of domains) total += parseQuantity(getGuestMemory(domain)) ?? 0;
  return total;
}
