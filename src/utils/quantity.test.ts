import { describe, expect, it } from 'vitest';
import { formatBytes, parseQuantity } from './quantity';

const GiB = 2 ** 30;

describe('parseQuantity', () => {
  it('parses binary, decimal, exponent and plain quantities', () => {
    expect(parseQuantity('65Gi')).toBe(65 * GiB);
    expect(parseQuantity('512Mi')).toBe(512 * 2 ** 20);
    expect(parseQuantity('1.5Ti')).toBe(1.5 * 2 ** 40);
    expect(parseQuantity('500M')).toBe(500e6);
    expect(parseQuantity('2G')).toBe(2e9);
    expect(parseQuantity('1e9')).toBe(1e9);
    expect(parseQuantity('1073741824')).toBe(GiB);
    expect(parseQuantity(1024)).toBe(1024);
  });

  it('rejects invalid values', () => {
    expect(parseQuantity(undefined)).toBeNull();
    expect(parseQuantity('')).toBeNull();
    expect(parseQuantity('10GB')).toBeNull();
    expect(parseQuantity('abc')).toBeNull();
  });
});

describe('formatBytes', () => {
  it('uses binary units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(65 * GiB)).toBe('65.0 GiB');
    expect(formatBytes(1536 * GiB)).toBe('1.5 TiB');
  });
});
