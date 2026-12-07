/** Shown instead of the export token in displayed commands; the copy button copies the real one. */
export const MASKED_TOKEN = '<token hidden, use the copy button>';

/** Returns the URL if it is an absolute http(s) URL, otherwise null (rejects javascript:, data:, ...). */
export function safeHttpUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function validPort(localPort: string): string {
  return /^\d{1,5}$/.test(localPort) ? localPort : '8443';
}

/**
 * Replaces the internal service hostname in a URL with localhost:<port>.
 * e.g. https://virt-export-xxx.default.svc/volumes/disk.img → https://localhost:8443/volumes/disk.img
 */
export function rewriteUrl(url: string, localPort: string): string {
  const port = validPort(localPort);
  try {
    const parsed = new URL(url);
    parsed.hostname = 'localhost';
    parsed.port = port;
    return parsed.toString();
  } catch {
    return url.replace(/https?:\/\/[^/]+/, `https://localhost:${port}`);
  }
}

/** KubeVirt export formats: raw, gzip (disk images), dir, tar.gz (filesystem volumes). */
export interface ExportDownload {
  url: string;
  /** File to save to; undefined for `dir`, which is a listing of the volume's files */
  output?: string;
}

/**
 * The URL and file name to download one export format. `dir` serves a directory listing
 * (the URL needs a trailing slash), so it has no single output file.
 */
export function exportDownload(volumeName: string, format: string, url: string): ExportDownload {
  switch (format) {
    case 'gzip':
      return { url, output: `${volumeName}.img.gz` };
    case 'tar.gz':
      return { url, output: `${volumeName}.tar.gz` };
    case 'dir':
      return { url: url.endsWith('/') ? url : `${url}/` };
    default:
      return { url, output: `${volumeName}.img` };
  }
}

/** Quote a value for a POSIX shell (single quotes), so status values cannot inject commands. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface CurlCommandOptions {
  /** Export URL from the VirtualMachineExport status (internal service URL) */
  url: string;
  /** Local port of the port-forward to the export service */
  localPort: string;
  /** Output file name; without it curl prints to stdout (used for the dir listing) */
  output?: string;
  /** Export token; omitted from the command when empty */
  token?: string;
  /** Path of the export's CA certificate. Without it the command uses -k (no TLS check). */
  caFile?: string;
}

/**
 * Build a curl command that downloads an export volume through a local port-forward.
 *
 * With `caFile` the server certificate is verified: curl keeps the service hostname of the
 * URL (which the export certificate is issued for) and `--connect-to` sends the connection
 * to localhost:<localPort>. Without it, the URL is rewritten to localhost and `-k` skips
 * the certificate check.
 */
export function buildCurlCommand(opts: CurlCommandOptions): string {
  const port = validPort(opts.localPort);
  const parts: string[] = [];
  let url = opts.url;
  let tls = '-k';
  if (opts.caFile) {
    try {
      const parsed = new URL(opts.url);
      const urlPort = parsed.port || (parsed.protocol === 'http:' ? '80' : '443');
      tls = `--cacert ${shellQuote(opts.caFile)} \\\n  --connect-to ${shellQuote(
        `${parsed.hostname}:${urlPort}:localhost:${port}`
      )}`;
    } catch {
      url = rewriteUrl(opts.url, port);
    }
  } else {
    url = rewriteUrl(opts.url, port);
  }
  parts.push(`curl ${tls}`);
  if (opts.token) parts.push(`-H ${shellQuote(`x-kubevirt-export-token: ${opts.token}`)}`);
  if (opts.output) parts.push(`-o ${shellQuote(opts.output)}`);
  parts.push(shellQuote(url));
  return parts.join(' \\\n  ');
}
