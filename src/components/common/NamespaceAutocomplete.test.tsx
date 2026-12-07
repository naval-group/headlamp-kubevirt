import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: (...args: unknown[]) => request(...args) },
  Utils: { getCluster: () => 'cluster-a' },
}));

import { getAllowedNamespaces, isValidNamespace } from '../../hooks/useNamespaces';
import NamespaceAutocomplete from './NamespaceAutocomplete';

afterEach(() => {
  request.mockReset();
  localStorage.clear();
});

describe('isValidNamespace', () => {
  it('accepts RFC 1123 labels only', () => {
    expect(isValidNamespace('tenant-a')).toBe(true);
    expect(isValidNamespace('a')).toBe(true);
    expect(isValidNamespace('a'.repeat(63))).toBe(true);
    expect(isValidNamespace('a'.repeat(64))).toBe(false);
    expect(isValidNamespace('Tenant-A')).toBe(false);
    expect(isValidNamespace('tenant_a')).toBe(false);
    expect(isValidNamespace('tenant.a')).toBe(false);
    expect(isValidNamespace('-tenant')).toBe(false);
    expect(isValidNamespace('')).toBe(false);
  });
});

describe('getAllowedNamespaces', () => {
  it("reads Headlamp's allowed namespaces cluster setting", () => {
    localStorage.setItem(
      'cluster_settings.cluster-a',
      JSON.stringify({ allowedNamespaces: ['tenant-a', 'site-a', 'Bad NS'] })
    );
    expect(getAllowedNamespaces('cluster-a')).toEqual(['tenant-a', 'site-a']);
    expect(getAllowedNamespaces('cluster-b')).toEqual([]);
    localStorage.setItem('cluster_settings.cluster-a', '{not json');
    expect(getAllowedNamespaces('cluster-a')).toEqual([]);
  });
});

describe('NamespaceAutocomplete', () => {
  it('accepts a typed namespace when listing namespaces is forbidden', async () => {
    request.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
    const onChange = vi.fn();
    render(<NamespaceAutocomplete value="default" onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'tenant-a' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith('tenant-a');
  });

  it('rejects an invalid typed name and shows an error', () => {
    request.mockResolvedValue({ items: [] });
    const onChange = vi.fn();
    render(<NamespaceAutocomplete value="default" onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Tenant_A' } });
    expect(screen.getByText(/Invalid namespace/)).toBeInTheDocument();
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('offers listed and allowed namespaces', async () => {
    localStorage.setItem(
      'cluster_settings.cluster-a',
      JSON.stringify({ allowedNamespaces: ['site-a'] })
    );
    request.mockResolvedValue({ items: [{ metadata: { name: 'tenant-a' } }] });
    render(<NamespaceAutocomplete value="" onChange={vi.fn()} />);
    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/namespaces'));
    const input = screen.getByRole('combobox');
    fireEvent.mouseDown(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(await screen.findByRole('option', { name: 'tenant-a' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'site-a' })).toBeInTheDocument();
  });
});
