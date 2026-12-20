import { describe, expect, it } from 'vitest';
import { findUserDataVolume, isIgnitionData, setDataField, withUserData } from './vmCloudInit';

describe('findUserDataVolume', () => {
  it('finds the volume whatever its name and tells ConfigDrive cloud-init from Ignition', () => {
    const noCloud = [{ name: 'disk0' }, { name: 'user-data', cloudInitNoCloud: { userData: 'x' } }];
    expect(findUserDataVolume(noCloud)).toMatchObject({
      index: 1,
      key: 'cloudInitNoCloud',
      mode: 'cloudInit',
    });
    expect(
      findUserDataVolume([{ name: 'cd', cloudInitConfigDrive: { userData: '#cloud-config\n' } }])
    ).toMatchObject({ key: 'cloudInitConfigDrive', mode: 'cloudInit' });
    expect(
      findUserDataVolume([
        { name: 'cd', cloudInitConfigDrive: { userData: '{"ignition":{"version":"3.3.0"}}' } },
      ])?.mode
    ).toBe('ignition');
    expect(findUserDataVolume([{ name: 'x', emptyDisk: {} }])).toBeNull();
  });
  it('detects Ignition JSON', () => {
    expect(isIgnitionData({ userData: ' {"ignition": {}} ' })).toBe(true);
    expect(isIgnitionData({ userData: '#cloud-config' })).toBe(false);
  });
});

describe('withUserData', () => {
  it('keeps the volume name, position and other fields', () => {
    const volumes = [
      { name: 'user-data', cloudInitNoCloud: { userData: 'old', networkData: 'net' } },
      { name: 'rootdisk', containerDisk: { image: 'img' } },
    ];
    expect(
      withUserData(volumes, s => setDataField(s, 'userData', 'inline', '#cloud-config\nnew'))
    ).toEqual([
      {
        name: 'user-data',
        cloudInitNoCloud: { userData: '#cloud-config\nnew', networkData: 'net' },
      },
      { name: 'rootdisk', containerDisk: { image: 'img' } },
    ]);
  });
  it('edits a ConfigDrive in place and adds "cloudinitdisk" when there is none', () => {
    const cd = [{ name: 'cd', cloudInitConfigDrive: { userData: 'a', networkData: 'n' } }];
    expect(withUserData(cd, s => setDataField(s, 'userData', 'secret', 'sec'))).toEqual([
      { name: 'cd', cloudInitConfigDrive: { secretRef: { name: 'sec' }, networkData: 'n' } },
    ]);
    expect(withUserData([], s => setDataField(s, 'userData', 'base64', 'YQ=='))).toEqual([
      { name: 'cloudinitdisk', cloudInitNoCloud: { userDataBase64: 'YQ==' } },
    ]);
  });
});

describe('findUserDataVolume with data that cannot be inspected', () => {
  it('reads a ConfigDrive with network data in a Secret or base64 as cloud-init', () => {
    for (const nd of [{ networkDataSecretRef: { name: 'nd' } }, { networkDataBase64: 'eA==' }]) {
      const v = [{ name: 'cd', cloudInitConfigDrive: { secretRef: { name: 'ud' }, ...nd } }];
      expect(findUserDataVolume(v)?.mode).toBe('cloudInit');
    }
  });
});

describe('base64 ConfigDrive user data', () => {
  it('is read as Ignition or cloud-init from its decoded content', () => {
    const ign = btoa('{"ignition":{"version":"3.3.0"}}');
    const cc = btoa('#cloud-config\nhostname: a\n');
    expect(
      findUserDataVolume([{ name: 'cd', cloudInitConfigDrive: { userDataBase64: ign } }])?.mode
    ).toBe('ignition');
    expect(
      findUserDataVolume([{ name: 'cd', cloudInitConfigDrive: { userDataBase64: cc } }])?.mode
    ).toBe('cloudInit');
  });
});
