import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import CreateTemplateWizard from './CreateTemplateWizard';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(() => Promise.resolve({ items: [] })) },
}));
// The Monaco editor as a plain textarea: value in, onChange out, like the real one
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="yaml" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Resource: { SimpleEditor: () => null },
}));
vi.mock('../VirtualMachines/VMFormFull', () => ({ default: () => null }));
vi.mock('../common/CRDDocsViewer', () => ({ default: () => null }));

function openEditor() {
  render(
    <SnackbarProvider>
      <CreateTemplateWizard open onClose={() => {}} />
    </SnackbarProvider>
  );
  fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
  return screen.getByLabelText('yaml') as HTMLTextAreaElement;
}

describe('CreateTemplateWizard YAML editor', () => {
  it('opening the editor tab shows the VM as YAML', () => {
    const editor = openEditor();
    expect(editor.value).toMatch(/kind: VirtualMachine/);
  });

  it('keeps the text as typed: a deleted value is not written back as null', () => {
    const editor = openEditor();
    const typed = editor.value.replace(/guest: 1Gi/, 'guest:');
    expect(typed).not.toBe(editor.value);
    fireEvent.change(editor, { target: { value: typed } });
    expect(editor.value).toBe(typed);
    expect(editor.value).not.toMatch(/guest: null/);
  });

  it('keeps formatting and comments while typing', () => {
    const editor = openEditor();
    const typed = `# my VM\napiVersion: kubevirt.io/v1\nkind: VirtualMachine\nmetadata: {name: "\${VM_NAME}"}\n`;
    fireEvent.change(editor, { target: { value: typed } });
    expect(editor.value).toBe(typed);
  });

  it('an emptied editor stays empty and says so', () => {
    const editor = openEditor();
    fireEvent.change(editor, { target: { value: '' } });
    expect(editor.value).toBe('');
    expect(screen.getByText('The VM YAML is empty')).toBeInTheDocument();
  });
});
