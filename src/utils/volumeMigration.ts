import { VMVolume } from '../types';

/** A volume to move to a new DataVolume, as prepared by VirtualMachine.prepareVolumeMigration. */
export interface VolumeReplacement {
  volumeName: string;
  /** PVC / DataVolume currently backing the volume (its DVT, if any, is removed). */
  pvcName: string;
  migrationDvtName: string;
  dvt: { metadata: { name: string } } & Record<string, unknown>;
}

interface VMLike {
  metadata?: { resourceVersion?: string };
  spec?: {
    dataVolumeTemplates?: Array<{ metadata?: { name?: string } }>;
    template?: { spec?: { volumes?: VMVolume[] } };
  };
}

/**
 * Build the merge patch that points volumes at new DataVolumes (volume migration or clone).
 *
 * `current` must be the VM as freshly read from the API server. The patch carries its
 * resourceVersion so the API server rejects it (409 Conflict) if the VM changed meanwhile,
 * instead of silently overwriting the concurrent change (the patch replaces whole lists).
 * Other volume fields (e.g. hotpluggable) are kept.
 */
export function buildVolumeReplacementPatch(
  current: VMLike,
  replacements: VolumeReplacement[],
  { migrate }: { migrate: boolean }
) {
  const volumes: VMVolume[] = current?.spec?.template?.spec?.volumes || [];
  const dataVolumeTemplates = current?.spec?.dataVolumeTemplates || [];

  // Build new DVTs: remove old ones, add new ones
  const oldPvcNames = new Set(replacements.map(p => p.pvcName));
  const filteredDvts = dataVolumeTemplates.filter(dvt => !oldPvcNames.has(dvt.metadata?.name));
  const newDvts = replacements.map(p => p.dvt);

  // Build new volumes array with swapped references
  const replacementMap = new Map(replacements.map(p => [p.volumeName, p.migrationDvtName]));
  const newVolumes = volumes.map((v: VMVolume) => {
    const newName = replacementMap.get(v.name);
    if (!newName) return v;
    const { persistentVolumeClaim, dataVolume, ...rest } = v;
    const hotpluggable = dataVolume?.hotpluggable ?? persistentVolumeClaim?.hotpluggable;
    return {
      ...rest,
      dataVolume: {
        ...dataVolume,
        name: newName,
        ...(hotpluggable !== undefined ? { hotpluggable } : {}),
      },
    };
  });

  return {
    metadata: { resourceVersion: current?.metadata?.resourceVersion },
    spec: {
      // No updateVolumesStrategy for a clone: the VM is stopped
      ...(migrate ? { updateVolumesStrategy: 'Migration' } : {}),
      dataVolumeTemplates: [...filteredDvts, ...newDvts],
      template: { spec: { volumes: newVolumes } },
    },
  };
}
