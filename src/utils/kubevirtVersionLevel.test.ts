import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./currentCluster', () => ({ currentCluster: () => 'site-a' }));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({ ApiProxy: { request: vi.fn() } }));

import { detectKubeVirtCapabilities } from './kubevirtVersion';

const request = ApiProxy.request as unknown as ReturnType<typeof vi.fn>;

describe('KubeVirt capability level from the version', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    request.mockReset();
  });

  it.each([
    ['v1.6.3', 'unknown'],
    ['v1.7.0', '1.7'],
    ['v1.8.1', '1.8+'],
    ['v1.10.0', '1.8+'],
    ['v2.0.0', '1.8+'],
    ['v2.10.2', '1.8+'],
  ])('%s is level %s', async (version, level) => {
    // Only the version is known: CRD schema and API group probes fail
    request.mockImplementation((url: string) =>
      url === '/apis/kubevirt.io/v1/kubevirts'
        ? Promise.resolve({ items: [{ status: { observedKubeVirtVersion: version } }] })
        : Promise.reject(Object.assign(new Error('forbidden'), { status: 403 }))
    );
    const caps = await detectKubeVirtCapabilities();
    expect(caps.level).toBe(level);
  });
});
