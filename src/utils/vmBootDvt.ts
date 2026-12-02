/**
 * The boot DataVolumeTemplate of a VM made with the form: the one with a `sourceRef`
 * (DataSource) or named "<vm>-boot-volume".
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

function isBootDvt(dvt: Obj | undefined): boolean {
  return !!(dvt?.spec?.sourceRef || dvt?.metadata?.name?.endsWith('-boot-volume'));
}

/** DataVolumeTemplates with the boot one replaced (or added first); the others are kept. */
export function withBootDvt(dvts: Obj[] | undefined, bootDvt: Obj): Obj[] {
  const out = [...(dvts || [])];
  const index = out.findIndex(isBootDvt);
  if (index >= 0) out[index] = bootDvt;
  else out.unshift(bootDvt);
  return out;
}
