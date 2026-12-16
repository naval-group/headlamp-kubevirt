import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Resource: { SimpleEditor: () => null },
}));
vi.mock('@monaco-editor/react', () => ({
  default: ({ options }: { options?: { readOnly?: boolean } }) => (
    <div data-testid="monaco" data-readonly={String(!!options?.readOnly)} />
  ),
}));
vi.mock('../components/common/CRDDocsViewer', () => ({ default: () => null }));

import useResourceActions from './useResourceActions';

/* eslint-disable @typescript-eslint/no-explicit-any */
const item = {
  getName: () => 'vm-a',
  getNamespace: () => 'tenant-a',
  jsonData: { kind: 'VirtualMachine', metadata: { name: 'vm-a', namespace: 'tenant-a' } },
  update: vi.fn(),
} as any;

let actions: ReturnType<typeof useResourceActions>;
function Harness() {
  actions = useResourceActions({ apiVersion: 'kubevirt.io/v1', kind: 'VirtualMachine' });
  return actions.ActionDialogs;
}

describe('useResourceActions', () => {
  it('"View YAML" is read-only: no Save button, read-only editor', () => {
    render(
      <SnackbarProvider>
        <Harness />
      </SnackbarProvider>
    );
    act(() => actions.setViewYamlItem(item));
    expect(screen.getByText(/View: vm-a/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('monaco')).toHaveAttribute('data-readonly', 'true');
  });

  it('"Edit" keeps the Save button', () => {
    render(
      <SnackbarProvider>
        <Harness />
      </SnackbarProvider>
    );
    act(() => actions.setEditItem(item));
    expect(screen.getByRole('button', { name: /save & apply/i })).toBeInTheDocument();
    expect(screen.getByTestId('monaco')).toHaveAttribute('data-readonly', 'false');
  });
});
