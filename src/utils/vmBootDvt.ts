/**
 * The boot DataVolumeTemplate of a VM made with the form: the one with a `sourceRef`
 * (DataSource) or named "<vm>-boot-volume".
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

export function isBootDvt(dvt: Obj | undefined): boolean {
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

/**
 * The spec without the boot DataVolumeTemplate and the volumes (and their disks) that use it,
 * so no volume is left pointing at a DataVolume that will never be created.
 */
export function withoutBootSource(spec: Obj): Obj {
  const dvts: Obj[] = spec?.dataVolumeTemplates || [];
  const boot = dvts.find(isBootDvt);
  if (!boot) return spec;
  const bootName = boot.metadata?.name;
  const rest = dvts.filter(d => d !== boot);
  const tspec = spec.template?.spec || {};
  const volumes: Obj[] = tspec.volumes || [];
  const removed = new Set(volumes.filter(v => v?.dataVolume?.name === bootName).map(v => v.name));
  const disks: Obj[] = tspec.domain?.devices?.disks || [];
  const out: Obj = { ...spec, dataVolumeTemplates: rest.length ? rest : undefined };
  if (spec.template) {
    out.template = {
      ...spec.template,
      spec: {
        ...tspec,
        volumes: volumes.filter(v => !removed.has(v.name)),
        ...(tspec.domain && {
          domain: {
            ...tspec.domain,
            devices: {
              ...(tspec.domain.devices || {}),
              disks: disks.filter(d => !removed.has(d.name)),
            },
          },
        }),
      },
    };
  }
  return out;
}
