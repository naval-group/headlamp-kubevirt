/**
 * Security sanitization helpers for user-facing inputs.
 */

/**
 * Sanitize a feature gate search query.
 * Only allows alphanumeric characters and dashes.
 */
export function sanitizeFeatureGateSearch(value: string): string {
  return value.replace(/[^a-zA-Z0-9-]/g, '');
}

/**
 * Sanitize a value before interpolating into a PromQL label matcher.
 * Allowlist: only keep characters safe inside a label value string.
 * Label values are K8s names/namespaces, so alphanumeric + dot/dash/underscore/colon.
 */
export function sanitizePromQL(value: string): string {
  return value.replace(/[^a-zA-Z0-9._\-:]/g, '');
}

/**
 * Validate a Kubernetes resource name (RFC 1123 DNS subdomain).
 * Returns the name if valid, throws otherwise.
 */
export function assertK8sName(value: string, label = 'name'): string {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(value) || value.length > 253) {
    throw new Error(`Invalid Kubernetes ${label}: ${value.slice(0, 64)}`);
  }
  return value;
}

/**
 * Validate a Kubernetes resource name, returning true/false.
 */
export function isValidK8sName(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*$/.test(value) && value.length <= 253;
}

/**
 * Validate a Kubernetes label value (RFC 1123).
 * Must be ≤63 chars, start/end with alphanumeric, middle can include [-_.].
 * Empty string is valid per K8s spec.
 */
export function isValidK8sLabelValue(value: string): boolean {
  if (value === '') return true;
  return /^[a-zA-Z0-9]([a-zA-Z0-9._-]{0,61}[a-zA-Z0-9])?$/.test(value);
}

/**
 * Validate a PCI vendor selector (e.g., "10DE:1DB6").
 * Format: 4 hex digits, colon, 4 hex digits.
 */
export function isValidPciSelector(value: string): boolean {
  return /^[0-9A-Fa-f]{4}:[0-9A-Fa-f]{4}$/.test(value);
}

/**
 * Validate a Kubernetes extended resource name (e.g., "nvidia.com/GP102GL").
 * Format: optional DNS domain prefix + "/" + name segment.
 */
export function isValidResourceName(value: string): boolean {
  return /^([a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\/)?[a-zA-Z0-9]([a-zA-Z0-9._-]{0,61}[a-zA-Z0-9])?$/.test(
    value
  );
}

/**
 * Validate a Kubernetes label key (e.g., "app.kubernetes.io/name").
 * Format: optional DNS prefix + "/" + name, name ≤63 chars.
 */
export function isValidK8sLabelKey(value: string): boolean {
  return /^([a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\/)?[a-zA-Z]([a-zA-Z0-9._-]{0,61}[a-zA-Z0-9])?$/.test(
    value
  );
}

/**
 * Validate a display column name — safe printable characters only.
 * Allows letters, digits, spaces, dashes, underscores. Max 64 chars.
 */
export function isValidColumnName(value: string): boolean {
  return /^[a-zA-Z0-9 _-]{1,64}$/.test(value);
}

/**
 * Validate a mediated device name selector (e.g., "GRID T4-2A").
 * Allows alphanumeric, spaces, dashes, underscores, dots. Max 128 chars.
 */
export function isValidMdevSelector(value: string): boolean {
  return /^[a-zA-Z0-9 ._-]{1,128}$/.test(value);
}

/** Max length of a message returned by safeError (longer ones are cut with an ellipsis). */
export const SAFE_ERROR_MAX_LENGTH = 300;

/** Generic texts for HTTP errors that carry no API message. */
const STATUS_TEXTS: Record<number, string> = {
  400: 'Bad request',
  401: 'Not authenticated',
  403: 'Permission denied',
  404: 'Resource not found',
  409: 'Resource conflict',
  422: 'Request rejected by validation',
  429: 'Too many requests',
};

function statusSummary(status: number): string {
  if (status >= 500) return 'Server error';
  return STATUS_TEXTS[status] || `Request failed (HTTP ${status})`;
}

/** Reason phrases Headlamp puts in front of the API message (`<statusText> - <message>`). */
const REASON_PHRASES: Record<string, number> = {
  'bad request': 400,
  unauthorized: 401,
  forbidden: 403,
  'not found': 404,
  conflict: 409,
  'unprocessable entity': 422,
  'too many requests': 429,
  'internal server error': 500,
  'bad gateway': 502,
  'service unavailable': 503,
  'gateway timeout': 504,
};

/**
 * Remove internals that must not be shown in the UI: stack frames, credentials and
 * query strings in URLs, bearer tokens. Whitespace is collapsed to single spaces.
 */
function scrubMessage(msg: string): string {
  return msg
    .replace(/\n\s*at [\s\S]*$/, '') // stack trace frames
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, '$1') // user:password@ in URLs
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#][^\s]*/gi, '$1') // URL query / fragment
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract a safe, user-friendly message from an error.
 * Logs the full error to console, returns a short summary for the UI.
 *
 * - The Kubernetes API message (Status.message, e.g. a webhook denial or a validation
 *   error) is returned when there is one: Headlamp's ApiProxy throws
 *   `Error("<statusText> - <message>")` with a numeric `status`.
 * - An HTTP error without an API message is mapped to a generic text by its status
 *   (any 5xx -> "Server error").
 * - Stack frames, URL credentials/query strings and bearer tokens are removed, and the
 *   result is capped at SAFE_ERROR_MAX_LENGTH characters (never cut at the first '.').
 */
export function safeError(e: unknown, context: string): string {
  console.error(`[${context}]`, e);
  const obj =
    e && typeof e === 'object'
      ? (e as { message?: unknown; status?: unknown; code?: unknown })
      : null;
  const raw = typeof e === 'string' ? e : obj && typeof obj.message === 'string' ? obj.message : '';
  let status =
    typeof obj?.status === 'number' ? obj.status : typeof obj?.code === 'number' ? obj.code : 0;

  let msg = raw.trim();
  // "<statusText> - <API message>" (statusText may be empty with HTTP/2)
  const apiMatch = msg.match(/^([A-Za-z ]*?) ?- ([\s\S]*)$/);
  if (apiMatch && (status || apiMatch[1].trim().toLowerCase() in REASON_PHRASES)) {
    status = status || REASON_PHRASES[apiMatch[1].trim().toLowerCase()];
    msg = apiMatch[2].trim();
    if (msg === 'undefined') msg = ''; // the response body had no message
  } else {
    // A bare status line such as "403", "404 Not Found" or "Internal Server Error"
    const bare = msg.match(/^(\d{3})\b(?:\s+[A-Za-z ]*)?$/);
    if (bare) {
      status = status || Number(bare[1]);
      msg = '';
    } else if (msg.toLowerCase() in REASON_PHRASES) {
      status = status || REASON_PHRASES[msg.toLowerCase()];
      msg = '';
    }
  }

  msg = scrubMessage(msg);
  if (!msg) return status ? statusSummary(status) : 'An unexpected error occurred';
  return msg.length > SAFE_ERROR_MAX_LENGTH
    ? msg.slice(0, SAFE_ERROR_MAX_LENGTH - 1).trimEnd() + '…'
    : msg;
}
