/**
 * Build a clean VM template for "Launch More Like This".
 * Keeps the full spec (disks, networks, cloud-init, etc.) as-is.
 * Strips runtime metadata and per-VM identity (MAC addresses, firmware uuid/serial),
 * renames every DVT (the boot disk's to <newname>-boot-volume so the form recognizes it)
 * and updates all internal references.
 */
export function buildLaunchTemplate(vmJson: Record<string, unknown>): Record<string, unknown> {
  const vm = JSON.parse(JSON.stringify(vmJson));
  const originalName = (vm.metadata?.name as string) || '';
  const newName = `${originalName}-copy`;

  vm.metadata = {
    name: newName,
    namespace: vm.metadata?.namespace || 'default',
    labels: vm.metadata?.labels || {},
    annotations: {},
  };

  // Remove runtime-only fields
  delete vm.status;
  delete vm.metadata.uid;
  delete vm.metadata.resourceVersion;
  delete vm.metadata.creationTimestamp;
  delete vm.metadata.generation;
  delete vm.metadata.managedFields;

  // Remove system annotations
  const sysAnnotations = [
    'kubectl.kubernetes.io/last-applied-configuration',
    'kubevirt.io/latest-observed-api-version',
    'kubevirt.io/storage-observed-api-version',
    'kubemacpool.io/transaction-timestamp',
  ];
  for (const key of sysAnnotations) {
    delete vm.metadata.annotations?.[key];
  }

  // Remove restore-related labels/annotations
  for (const store of [vm.metadata.labels, vm.metadata.annotations]) {
    if (store) {
      for (const key of Object.keys(store)) {
        if (key.startsWith('restore.kubevirt.io/')) delete store[key];
      }
    }
  }

  // Rename every DVT so the copy does not clash with the source VM's DataVolumes:
  // the boot disk's to <newname>-boot-volume so the form recognizes it, the others to
  // <newname>-<suffix>. Update the volumes (and the boot disk) that reference them.
  const dvts = vm.spec?.dataVolumeTemplates as
    | Array<{ metadata?: { name?: string; creationTimestamp?: string } }>
    | undefined;
  const volumes = (vm.spec?.template?.spec?.volumes || []) as Array<{
    name?: string;
    dataVolume?: { name?: string };
    persistentVolumeClaim?: { claimName?: string };
  }>;
  const disks = (vm.spec?.template?.spec?.domain?.devices?.disks || []) as Array<{
    name?: string;
    bootOrder?: number;
  }>;

  // The boot DVT is the one behind the disk KubeVirt boots from: the lowest bootOrder, or the
  // first disk when none has one. A VM that boots from a containerDisk (or a PVC that is not a
  // DVT) has no boot DVT, so none of its data DVTs becomes "-boot-volume".
  const ordered = disks.filter(d => typeof d.bootOrder === 'number');
  const bootDisk = ordered.length
    ? ordered.reduce((a, b) => ((b.bootOrder as number) < (a.bootOrder as number) ? b : a))
    : disks[0];
  const bootVolume = volumes.find(v => v.name === bootDisk?.name);
  const bootDvtName = bootVolume?.dataVolume?.name || bootVolume?.persistentVolumeClaim?.claimName;

  const usedNames = new Set<string>();
  const uniqueName = (base: string) => {
    let name = base;
    for (let i = 2; usedNames.has(name); i++) name = `${base}-${i}`;
    usedNames.add(name);
    return name;
  };

  // Reserve the boot name first, so a data DVT whose own name ends in "-boot-volume" cannot take it
  const hasBootDvt = (dvts || []).some(d => d.metadata?.name && d.metadata.name === bootDvtName);
  if (hasBootDvt) usedNames.add(`${newName}-boot-volume`);

  (dvts || []).forEach(dvt => {
    dvt.metadata = dvt.metadata || {};
    const oldDvtName = dvt.metadata.name || '';
    const isBoot = hasBootDvt && oldDvtName === bootDvtName;
    const suffix =
      originalName && oldDvtName.startsWith(`${originalName}-`)
        ? oldDvtName.slice(originalName.length + 1)
        : oldDvtName;
    // A data DVT must not end in "-boot-volume" (e.g. a copy made before this fix), or the form
    // would treat it as the boot disk
    const dataSuffix = !suffix || suffix.endsWith('boot-volume') ? 'volume' : suffix;
    const newDvtName = isBoot ? `${newName}-boot-volume` : uniqueName(`${newName}-${dataSuffix}`);

    // Rename DVT
    dvt.metadata.name = newDvtName;
    delete dvt.metadata.creationTimestamp;

    for (const vol of volumes) {
      if (vol.dataVolume?.name === oldDvtName) {
        vol.dataVolume.name = newDvtName;
      } else if (vol.persistentVolumeClaim?.claimName === oldDvtName) {
        vol.persistentVolumeClaim.claimName = newDvtName;
      } else {
        continue;
      }

      // The boot volume and its disk take the DVT name so the form recognizes them
      if (isBoot) {
        const oldVolName = vol.name as string;
        vol.name = newDvtName;
        const bootDisk = disks.find(d => d.name === oldVolName);
        if (bootDisk) {
          bootDisk.name = newDvtName;
        }
      }
    }
  });

  // Remove runtime-injected fields
  delete vm.spec?.template?.metadata?.creationTimestamp;

  // Remove MAC addresses — let kubemacpool assign new ones
  const interfaces = vm.spec?.template?.spec?.domain?.devices?.interfaces;
  if (interfaces) {
    for (const iface of interfaces as Array<{ macAddress?: string }>) {
      delete iface.macAddress;
    }
  }

  // Remove the per-VM SMBIOS identity (firmware uuid and serial) — the new VM gets its own.
  // Keep the rest of firmware (bootloader EFI/SecureBoot, kernelBoot, ...) or the guest won't boot.
  const firmware = vm.spec?.template?.spec?.domain?.firmware;
  if (firmware) {
    delete firmware.uuid;
    delete firmware.serial;
    if (Object.keys(firmware).length === 0) {
      delete vm.spec.template.spec.domain.firmware;
    }
  }

  return vm;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

/**
 * A new VM's spec after the VM is renamed from `oldName` to `newName`: the DataVolumeTemplates
 * named after the VM ("<oldName>-<suffix>", e.g. those of a "Launch more like this" copy) take the
 * new name, and so do the volumes that use them. Otherwise two copies of one VM would share their
 * data disks' DataVolumes. The boot template ("-boot-volume") is left to the form's boot logic.
 */
export function withVmDataVolumeNames(spec: Obj, oldName: string, newName: string): Obj {
  if (!oldName || !newName || oldName === newName) return spec;
  const prefix = `${oldName}-`;
  const renames = new Map<string, string>();
  for (const d of (spec?.dataVolumeTemplates || []) as Obj[]) {
    const name: string = d?.metadata?.name || '';
    if (name.startsWith(prefix) && !name.endsWith('-boot-volume')) {
      renames.set(name, `${newName}-${name.slice(prefix.length)}`);
    }
  }
  if (renames.size === 0) return spec;
  const tspec = spec.template?.spec || {};
  return {
    ...spec,
    dataVolumeTemplates: (spec.dataVolumeTemplates as Obj[]).map(d =>
      renames.has(d?.metadata?.name)
        ? { ...d, metadata: { ...d.metadata, name: renames.get(d.metadata.name) } }
        : d
    ),
    template: {
      ...spec.template,
      spec: {
        ...tspec,
        volumes: ((tspec.volumes || []) as Obj[]).map(v =>
          v?.dataVolume && renames.has(v.dataVolume.name)
            ? { ...v, dataVolume: { ...v.dataVolume, name: renames.get(v.dataVolume.name) } }
            : v
        ),
      },
    },
  };
}
