import { describe, expect, it } from 'vitest';
import { withBootDvt, withoutBootSource } from './vmBootDvt';

const data = { metadata: { name: 'vm-disk-1' }, spec: { source: { blank: {} } } };
const boot = (ds: string) => ({
  metadata: { name: 'vm-boot-volume' },
  spec: { sourceRef: { kind: 'DataSource', name: ds } },
});

describe('withBootDvt', () => {
  it('keeps the DataVolumeTemplates of added disks', () => {
    expect(withBootDvt([data], boot('fedora'))).toEqual([boot('fedora'), data]);
  });
  it('replaces the existing boot DataVolumeTemplate in place', () => {
    expect(withBootDvt([data, boot('fedora')], boot('ubuntu'))).toEqual([data, boot('ubuntu')]);
    expect(withBootDvt(undefined, boot('fedora'))).toEqual([boot('fedora')]);
  });
});

describe('withoutBootSource', () => {
  it('removes the boot DataVolumeTemplate with its volume and disk, keeping the others', () => {
    const spec = {
      dataVolumeTemplates: [boot('fedora'), data],
      template: {
        spec: {
          domain: {
            devices: {
              disks: [{ name: 'vm-boot-volume' }, { name: 'disk-1' }],
            },
          },
          volumes: [
            { name: 'vm-boot-volume', dataVolume: { name: 'vm-boot-volume' } },
            { name: 'disk-1', dataVolume: { name: 'vm-disk-1' } },
          ],
        },
      },
    };
    expect(withoutBootSource(spec)).toEqual({
      dataVolumeTemplates: [data],
      template: {
        spec: {
          domain: { devices: { disks: [{ name: 'disk-1' }] } },
          volumes: [{ name: 'disk-1', dataVolume: { name: 'vm-disk-1' } }],
        },
      },
    });
  });
});
