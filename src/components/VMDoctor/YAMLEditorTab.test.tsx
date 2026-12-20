import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(() => Promise.resolve({ items: [] })) },
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Resource: { SimpleEditor: () => null },
}));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea data-testid="editor" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));
vi.mock('../VirtualMachines/VirtualMachine', () => ({ default: class {} }));

import YAMLEditorTab from './YAMLEditorTab';

/* eslint-disable @typescript-eslint/no-explicit-any */
const vmItem = (memory: string, rv: string): any => ({
  jsonData: {
    apiVersion: 'kubevirt.io/v1',
    kind: 'VirtualMachine',
    metadata: { name: 'vm-a', namespace: 'tenant-a', resourceVersion: rv },
    spec: { memory },
  },
  getName: () => 'vm-a',
  getNamespace: () => 'tenant-a',
});

function tab(item: any) {
  return (
    <SnackbarProvider>
      <YAMLEditorTab vmName="vm-a" namespace="tenant-a" vmItem={item} podName="" />
    </SnackbarProvider>
  );
}

const editor = () => screen.getByTestId('editor') as HTMLTextAreaElement;

describe('YAMLEditorTab', () => {
  it('follows server updates while there are no local edits', () => {
    const { rerender } = render(tab(vmItem('1Gi', '1')));
    expect(editor().value).toContain('memory: 1Gi');
    rerender(tab(vmItem('2Gi', '2')));
    expect(editor().value).toContain('memory: 2Gi');
    expect(screen.queryByText(/changed on the cluster/)).not.toBeInTheDocument();
  });

  it('keeps unsaved edits when the server copy changes, and offers a reload', () => {
    const { rerender } = render(tab(vmItem('1Gi', '1')));
    fireEvent.change(editor(), { target: { value: editor().value.replace('1Gi', '4Gi') } });

    rerender(tab(vmItem('2Gi', '2')));
    expect(editor().value).toContain('memory: 4Gi');
    expect(screen.getByText(/changed on the cluster/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(editor().value).toContain('memory: 2Gi');
    expect(screen.queryByText(/changed on the cluster/)).not.toBeInTheDocument();
  });
});
