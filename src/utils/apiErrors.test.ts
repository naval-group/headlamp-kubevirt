import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isFinalApiError, isTransientApiError, pollUntilFinalError } from './apiErrors';

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe('API error classes', () => {
  it('treats 403 and 404 as final', () => {
    expect(isFinalApiError(httpError(403))).toBe(true);
    expect(isFinalApiError(httpError(404))).toBe(true);
    expect(isFinalApiError(httpError(502))).toBe(false);
    expect(isFinalApiError(new Error('Failed to fetch'))).toBe(false);
  });

  it('treats no status, 401 and 5xx as transient', () => {
    expect(isTransientApiError(new Error('Failed to fetch'))).toBe(true);
    expect(isTransientApiError(httpError(401))).toBe(true);
    expect(isTransientApiError(httpError(502))).toBe(true);
    expect(isTransientApiError(httpError(403))).toBe(false);
    expect(isTransientApiError(httpError(404))).toBe(false);
  });
});

describe('pollUntilFinalError', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('polls until stopped', async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    const stop = pollUntilFinalError(check, 10_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(check).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(check).toHaveBeenCalledTimes(4);
  });

  it('keeps polling after a transient error', async () => {
    const check = vi.fn().mockRejectedValueOnce(httpError(502)).mockResolvedValue(undefined);
    const stop = pollUntilFinalError(check, 10_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(check).toHaveBeenCalledTimes(3);
    stop();
  });

  it.each([403, 404])('stops polling on %i', async status => {
    const check = vi.fn().mockRejectedValue(httpError(status));
    pollUntilFinalError(check, 10_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
