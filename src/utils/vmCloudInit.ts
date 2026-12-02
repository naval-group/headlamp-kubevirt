/**
 * The VM's user-data volume (cloud-init NoCloud, cloud-init ConfigDrive, or Ignition, which
 * KubeVirt passes on a ConfigDrive) as the VM form edits it. The form keeps the volume's own name
 * (it need not be "cloudinitdisk": its disk refers to it by name), its position, and the fields
 * it does not edit.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

export type UserDataKey = 'cloudInitNoCloud' | 'cloudInitConfigDrive';

export const DEFAULT_USER_DATA_VOLUME = 'cloudinitdisk';

/** Whether ConfigDrive user data is an Ignition config (JSON with an "ignition" key). */
export function isIgnitionData(source: Obj | undefined): boolean {
  if (source?.userData === undefined) return false;
  const text = String(source.userData).trim();
  if (!text.startsWith('{')) return false;
  try {
    return !!JSON.parse(text)?.ignition;
  } catch {
    return /"ignition"\s*:/.test(text);
  }
}

/** Network data in any form (only cloud-init has network data; Ignition does not). */
function hasNetworkData(source: Obj): boolean {
  return !!(source.networkData || source.networkDataBase64 || source.networkDataSecretRef);
}

export interface UserDataVolume {
  index: number;
  volume: Obj;
  key: UserDataKey;
  /** 'ignition' for a ConfigDrive carrying an Ignition config, else 'cloudInit' */
  mode: 'cloudInit' | 'ignition';
}

/** The VM's user-data volume, or null. */
export function findUserDataVolume(volumes: Obj[] | undefined): UserDataVolume | null {
  const list = volumes || [];
  const index = list.findIndex(v => v?.cloudInitNoCloud || v?.cloudInitConfigDrive);
  if (index === -1) return null;
  const volume = list[index];
  const key: UserDataKey = volume.cloudInitNoCloud ? 'cloudInitNoCloud' : 'cloudInitConfigDrive';
  const mode =
    key === 'cloudInitConfigDrive' &&
    (isIgnitionData(volume.cloudInitConfigDrive) ||
      // A ConfigDrive with only base64/secret data cannot be inspected: keep the old reading
      (volume.cloudInitConfigDrive.userData === undefined &&
        !hasNetworkData(volume.cloudInitConfigDrive)))
      ? 'ignition'
      : 'cloudInit';
  return { index, volume, key, mode };
}

/**
 * Volumes with the user-data source changed by `update` (which gets a copy of the current source,
 * or {} when there is none). The volume keeps its name, position and other fields; a new one is
 * added as "cloudinitdisk" with `newKey`.
 */
export function withUserData(
  volumes: Obj[] | undefined,
  update: (source: Obj) => Obj,
  newKey: UserDataKey = 'cloudInitNoCloud'
): Obj[] {
  const list = [...(volumes || [])];
  const found = findUserDataVolume(list);
  if (!found) {
    list.push({ name: DEFAULT_USER_DATA_VOLUME, [newKey]: update({}) });
    return list;
  }
  list[found.index] = {
    ...found.volume,
    [found.key]: update({ ...(found.volume[found.key] || {}) }),
  };
  return list;
}

/** Set one kind of data (user data or network data) as inline, base64 or a Secret reference. */
export function setDataField(
  source: Obj,
  kind: 'userData' | 'networkData',
  type: 'inline' | 'base64' | 'secret',
  data: string
): Obj {
  const out = { ...source };
  const keys =
    kind === 'userData'
      ? { inline: 'userData', base64: 'userDataBase64', secret: 'secretRef' }
      : { inline: 'networkData', base64: 'networkDataBase64', secret: 'networkDataSecretRef' };
  for (const k of Object.values(keys)) delete out[k];
  out[keys[type]] = type === 'secret' ? { name: data } : data;
  return out;
}
