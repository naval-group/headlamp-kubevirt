/** HTTP status of a failed ApiProxy request (undefined for network errors and the like). */
export function apiErrorStatus(err: unknown): number | undefined {
  return (err as { status?: number } | null | undefined)?.status;
}

/**
 * 403 (no access) and 404 (not served / not installed) are final answers: asking again will not
 * change them, so loaders stop at once instead of retrying.
 */
export function isFinalApiError(err: unknown): boolean {
  const status = apiErrorStatus(err);
  return status === 403 || status === 404;
}

/**
 * Failures worth retrying: no answer at all, 401 (token not ready yet, e.g. right after login)
 * and 5xx (API server or proxy not answering yet).
 */
export function isTransientApiError(err: unknown): boolean {
  const status = apiErrorStatus(err);
  return status === undefined || status === 401 || status >= 500;
}

/**
 * Run `check` now and then every `intervalMs`, until the returned stop function is called or
 * `check` fails with a final error (403/404): then the answer will not change, so stop polling.
 * Other failures are ignored and the next tick tries again.
 */
export function pollUntilFinalError(check: () => Promise<void>, intervalMs: number): () => void {
  let stopped = false;
  const run = () => {
    if (stopped) return;
    check().catch(err => {
      if (isFinalApiError(err)) stop();
    });
  };
  const intervalId = setInterval(run, intervalMs);
  const stop = () => {
    stopped = true;
    clearInterval(intervalId);
  };
  run();
  return stop;
}
