import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProcessTemplateDialog from './ProcessTemplateDialog';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(() => Promise.resolve({})) },
}));

const request = vi.mocked(ApiProxy.request);

function fakeTemplate(vmNamespace: string | undefined, params: Array<Record<string, unknown>>) {
  const vm = {
    apiVersion: 'kubevirt.io/v1',
    kind: 'VirtualMachine',
    metadata: { name: '${VM_NAME}', ...(vmNamespace ? { namespace: vmNamespace } : {}) },
    spec: { runStrategy: 'Halted', template: { spec: { domain: { devices: {} } } } },
  };
  return {
    getName: () => 'tpl-a',
    getNamespace: () => 'templates',
    getParameters: () => params,
    getMessage: () => '',
    getVirtualMachineSpec: () => vm,
  } as never;
}

function renderDialog(template: never) {
  render(
    <SnackbarProvider>
      <ProcessTemplateDialog open onClose={() => {}} template={template} />
    </SnackbarProvider>
  );
}

const vmName = () => screen.getAllByRole('textbox')[0];

describe('ProcessTemplateDialog namespace', () => {
  beforeEach(() => request.mockClear());

  it("has no namespace box; the VM goes to the template VM's namespace", async () => {
    renderDialog(fakeTemplate('tenant-a', [{ name: 'VM_NAME', required: true }]));
    expect(screen.queryByLabelText(/Namespace/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(1); // only VM_NAME
    expect(screen.getByText('tenant-a')).toBeInTheDocument();

    fireEvent.change(vmName(), { target: { value: 'vm-1' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create VM/ })));
    expect(request).toHaveBeenCalledWith(
      '/apis/kubevirt.io/v1/namespaces/tenant-a/virtualmachines',
      expect.objectContaining({ method: 'POST' })
    );
    const body = JSON.parse((request.mock.calls[0][1] as { body: string }).body);
    expect(body.metadata).toEqual({ name: 'vm-1', namespace: 'tenant-a' });
  });

  it("uses the template's namespace when its VM has none", () => {
    renderDialog(fakeTemplate(undefined, [{ name: 'VM_NAME' }]));
    expect(screen.getByText('templates')).toBeInTheDocument();
  });

  it('lets the user choose the namespace only through a template parameter', async () => {
    renderDialog(
      fakeTemplate('${TARGET_NS}', [
        { name: 'VM_NAME', required: true },
        { name: 'TARGET_NS', displayName: 'Target namespace', value: 'tenant-b' },
      ])
    );
    expect(screen.getByText('tenant-b')).toBeInTheDocument();
    const [nameBox, nsBox] = screen.getAllByRole('textbox');
    fireEvent.change(nameBox, { target: { value: 'vm-2' } });
    fireEvent.change(nsBox, { target: { value: 'tenant-c' } });
    expect(screen.getByText('tenant-c')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create VM/ })));
    expect(request).toHaveBeenCalledWith(
      '/apis/kubevirt.io/v1/namespaces/tenant-c/virtualmachines',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('refuses a parameter value that is not a namespace name', async () => {
    renderDialog(fakeTemplate('${TARGET_NS}', [{ name: 'VM_NAME' }, { name: 'TARGET_NS' }]));
    const [nameBox, nsBox] = screen.getAllByRole('textbox');
    fireEvent.change(nameBox, { target: { value: 'vm-3' } });
    fireEvent.change(nsBox, { target: { value: 'Not Valid' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create VM/ })));
    expect(screen.getByText(/is not a valid namespace: check TARGET_NS/)).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
