import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./currentCluster', () => ({ currentCluster: () => 'site-a' }));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({ ApiProxy: { request: vi.fn() } }));
vi.mock('@kinvolk/headlamp-plugin/lib/components/common', () => ({ SectionBox: () => null }));

import {
  areFeatureGatesLoaded,
  areFeatureGatesReliable,
  cancelFeatureGateRetry,
  loadFeatureGates,
  updateFeatureGates,
} from './featureGates';

const request = ApiProxy.request as unknown as ReturnType<typeof vi.fn>;
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe('loadFeatureGates retries', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    request.mockReset();
    cancelFeatureGateRetry();
    updateFeatureGates([], [], null);
  });
  afterEach(() => {
    cancelFeatureGateRetry();
    vi.useRealTimers();
  });

  it.each([403, 404])('fails open at once on %i, without retrying', async status => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    request.mockRejectedValue(httpError(status));
    await loadFeatureGates();

    expect(areFeatureGatesLoaded()).toBe(true);
    expect(areFeatureGatesReliable()).toBe(false); // gated sidebar entries stay visible
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a 503', httpError(503)],
    ['a 401', httpError(401)],
    ['a network error', new Error('Failed to fetch')],
  ])('keeps retrying after %s', async (_label, error) => {
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    request.mockRejectedValueOnce(error).mockResolvedValueOnce({
      items: [{ status: { observedKubeVirtVersion: 'v1.8.0' } }],
    });
    await loadFeatureGates();
    expect(request).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(request).toHaveBeenCalledTimes(2);
    expect(areFeatureGatesReliable()).toBe(true);
  });
});
