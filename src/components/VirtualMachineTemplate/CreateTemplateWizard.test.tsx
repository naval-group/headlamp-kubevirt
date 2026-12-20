import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, fireEvent, render, screen } from '@testing-library/react';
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

  it('the typed text, even half-typed, is kept when leaving and reopening the editor tab', () => {
    const editor = openEditor();
    const typed = editor.value.replace(/guest: 1Gi/, "guest: '${{MEM");
    fireEvent.change(editor, { target: { value: typed } });
    fireEvent.click(screen.getByRole('tab', { name: /Documentation/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
    expect((screen.getByLabelText('yaml') as HTMLTextAreaElement).value).toBe(typed);
  });

  it('an emptied editor stays empty and says so', () => {
    const editor = openEditor();
    fireEvent.change(editor, { target: { value: '' } });
    expect(editor.value).toBe('');
    expect(screen.getByText('The VM YAML is empty')).toBeInTheDocument();
  });
});

describe('CreateTemplateWizard edit', () => {
  const tpl = (rv: string, cores: string) => ({
    apiVersion: 'template.kubevirt.io/v1alpha1',
    kind: 'VirtualMachineTemplate',
    metadata: { name: 'tpl-a', namespace: 'tenant-a', resourceVersion: rv },
    spec: {
      parameters: [{ name: 'VM_NAME' }, { name: 'CORES', value: '2' }],
      virtualMachine: {
        apiVersion: 'kubevirt.io/v1',
        kind: 'VirtualMachine',
        metadata: { name: '${VM_NAME}' },
        spec: { template: { spec: { domain: { cpu: { cores } } } } },
      },
    },
  });

  it('loads the latest template from the cluster, not the older copy the page has', async () => {
    const request = vi.mocked(ApiProxy.request);
    request.mockImplementation((url: string, opts?: { method?: string }) =>
      Promise.resolve(
        url.endsWith('/virtualmachinetemplates/tpl-a') && !opts?.method
          ? tpl('2', '${{CORES}}')
          : {}
      )
    );
    const stale = tpl('1', '${CORES}');
    const page = {
      jsonData: stale,
      getName: () => 'tpl-a',
      getNamespace: () => 'tenant-a',
    } as never;
    render(
      <SnackbarProvider>
        <CreateTemplateWizard open onClose={() => {}} initialTemplate={page} />
      </SnackbarProvider>
    );
    await act(() => new Promise(r => setTimeout(r, 0)));
    expect(request).toHaveBeenCalledWith(
      '/apis/template.kubevirt.io/v1alpha1/namespaces/tenant-a/virtualmachinetemplates/tpl-a'
    );
    fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
    const text = (screen.getByLabelText('yaml') as HTMLTextAreaElement).value;
    expect(text).toMatch(/cores: \$\{\{CORES\}\}/);
    expect(text).not.toMatch(/cores: \$\{CORES\}/);
  });
});
