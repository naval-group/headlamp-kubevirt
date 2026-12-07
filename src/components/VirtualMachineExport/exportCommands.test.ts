import { describe, expect, it } from 'vitest';
import {
  buildCurlCommand,
  exportDownload,
  MASKED_TOKEN,
  rewriteUrl,
  safeHttpUrl,
  shellQuote,
} from './exportCommands';

const url = 'https://virt-export-vm-a.tenant-a.svc/volumes/disk-a/disk.img';

describe('safeHttpUrl', () => {
  it('accepts http(s) and rejects other schemes', () => {
    expect(safeHttpUrl(url)).toBe(url);
    expect(safeHttpUrl('http://site-a.example/x')).toBe('http://site-a.example/x');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl(' JavaScript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<b>x</b>')).toBeNull();
    expect(safeHttpUrl('/relative/path')).toBeNull();
    expect(safeHttpUrl(undefined)).toBeNull();
  });
});

describe('exportDownload', () => {
  const u = 'https://h.ns.svc:8443/volumes/v/x';
  it('names the output file by format', () => {
    expect(exportDownload('v', 'raw', u)).toEqual({ url: u, output: 'v.img' });
    expect(exportDownload('v', 'gzip', u)).toEqual({ url: u, output: 'v.img.gz' });
    expect(exportDownload('v', 'tar.gz', u)).toEqual({ url: u, output: 'v.tar.gz' });
  });

  it('lists a dir export instead of saving it as one file', () => {
    const dir = exportDownload('v', 'dir', 'https://h.ns.svc:8443/volumes/v/dir');
    expect(dir).toEqual({ url: 'https://h.ns.svc:8443/volumes/v/dir/' });
    const cmd = buildCurlCommand({ ...dir, localPort: '8443' });
    expect(cmd).not.toContain('-o ');
    expect(cmd).toContain("'https://localhost:8443/volumes/v/dir/'");
  });
});

describe('buildCurlCommand', () => {
  it('verifies the export certificate with --cacert and --connect-to', () => {
    const cmd = buildCurlCommand({
      url,
      localPort: '9443',
      output: 'disk-a.img',
      token: 'secret-token',
      caFile: 'export-ca.crt',
    });
    expect(cmd).not.toContain(' -k');
    expect(cmd).toContain("--cacert 'export-ca.crt'");
    expect(cmd).toContain("--connect-to 'virt-export-vm-a.tenant-a.svc:443:localhost:9443'");
    expect(cmd).toContain("-H 'x-kubevirt-export-token: secret-token'");
    expect(cmd).toContain(`'${url}'`);
  });

  it('uses -k with the URL rewritten to localhost without a certificate', () => {
    const cmd = buildCurlCommand({ url, localPort: '9443', output: 'disk-a.img' });
    expect(cmd).toMatch(/^curl -k /);
    expect(cmd).toContain("'https://localhost:9443/volumes/disk-a/disk.img'");
    expect(cmd).not.toContain('x-kubevirt-export-token');
  });

  it('can show a masked token', () => {
    const cmd = buildCurlCommand({ url, localPort: '8443', output: 'a.img', token: MASKED_TOKEN });
    expect(cmd).not.toContain('secret-token');
    expect(cmd).toContain(MASKED_TOKEN);
  });

  it('quotes status values so they cannot inject shell commands', () => {
    const cmd = buildCurlCommand({
      url: "https://virt-export-vm-a.tenant-a.svc/x'$(touch /tmp/a)'",
      localPort: '8443',
      output: "disk'; rm -rf ~; echo '.img",
    });
    expect(cmd).toContain(`-o ${shellQuote("disk'; rm -rf ~; echo '.img")}`);
    expect(shellQuote("a'b")).toBe(`'a'\\''b'`);
  });

  it('rewriteUrl falls back to port 8443 for an invalid port', () => {
    expect(rewriteUrl(url, 'abc')).toBe('https://localhost:8443/volumes/disk-a/disk.img');
  });
});
