/**
 * Kubernetes quantities: parsing to bytes and formatting bytes for display. Shared by the memory
 * and storage helpers.
 */

const BINARY: Record<string, number> = {
  Ki: 2 ** 10,
  Mi: 2 ** 20,
  Gi: 2 ** 30,
  Ti: 2 ** 40,
  Pi: 2 ** 50,
  Ei: 2 ** 60,
};
const DECIMAL: Record<string, number> = {
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
};

/** Kubernetes quantity (e.g. "65Gi", "500M", "1e9", "1073741824") in bytes, or null if invalid. */
export function parseQuantity(q: string | number | undefined | null): number | null {
  if (q === undefined || q === null) return null;
  const m = String(q)
    .trim()
    .match(/^([0-9]+(?:\.[0-9]+)?)(?:([eE][-+]?[0-9]+)|(Ki|Mi|Gi|Ti|Pi|Ei|k|K|M|G|T|P|E))?$/);
  if (!m) return null;
  let value = parseFloat(m[1]);
  if (m[2]) value *= Math.pow(10, parseInt(m[2].slice(1), 10));
  else if (m[3]) value *= BINARY[m[3]] ?? DECIMAL[m[3]];
  return Number.isFinite(value) ? value : null;
}

/** "65.0 GiB", "1.2 TiB". */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
