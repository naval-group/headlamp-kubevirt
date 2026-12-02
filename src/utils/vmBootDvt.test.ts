import { describe, expect, it } from 'vitest';
import { withBootDvt } from './vmBootDvt';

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
