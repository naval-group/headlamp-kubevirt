import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SnackbarProvider } from 'notistack';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import CreateTemplateWizard from './CreateTemplateWizard';

// The real VM form (Form tab), with its lists empty
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn().mockResolvedValue({ items: [] }) },
  K8s: { useCluster: () => 'site-a' },
}));
vi.mock('../BootableVolumes/DataSource', () => ({ default: { useList: () => ({ items: [] }) } }));
vi.mock('../InstanceTypes/VirtualMachineClusterInstanceType', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../../kubevirt/KubeVirt', () => ({ default: { useList: () => ({ items: [] }) } }));
vi.mock('../NetworkAttachmentDefinitions/NetworkAttachmentDefinition', () => ({
  default: { useList: () => ({ items: [] }) },
}));
vi.mock('../../hooks/useFeatureGate', () => ({ default: () => false }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="yaml" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Resource: { SimpleEditor: () => null },
}));
vi.mock('../common/CRDDocsViewer', () => ({ default: () => null }));

const YAML = `apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: \${VM_NAME}
  namespace: tenant-a
spec:
  runStrategy: Halted
  template:
    spec:
      domain:
        cpu:
          cores: '\${{CORES}}'
        memory:
          guest: \${MEMORY}
        devices: {}
`;

describe('CreateTemplateWizard: parameters survive the Form tab', { timeout: 20000 }, () => {
  it('a typed parameter in cpu.cores is still there after visiting the Form tab', async () => {
    render(
      <SnackbarProvider>
        <CreateTemplateWizard open onClose={() => {}} />
      </SnackbarProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
    fireEvent.change(screen.getByLabelText('yaml'), { target: { value: YAML } });
    fireEvent.click(screen.getByRole('tab', { name: /Form/ }));
    await act(() => new Promise(r => setTimeout(r, 0)));
    fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
    const text = (screen.getByLabelText('yaml') as HTMLTextAreaElement).value;
    // The form leaves the VM as it is, so the editor still has the text exactly as typed
    expect(text).toBe(YAML);
  });

  it('the typed text, even invalid, is kept when leaving and reopening the editor tab', () => {
    render(
      <SnackbarProvider>
        <CreateTemplateWizard open onClose={() => {}} />
      </SnackbarProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
    fireEvent.change(screen.getByLabelText('yaml'), { target: { value: YAML } });
    const halfTyped = YAML.replace("cores: '${{CORES}}'", "cores: '${{COR");
    fireEvent.change(screen.getByLabelText('yaml'), { target: { value: halfTyped } });
    fireEvent.click(screen.getByRole('tab', { name: /Documentation/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Editor/ }));
    expect((screen.getByLabelText('yaml') as HTMLTextAreaElement).value).toBe(halfTyped);
  });
});
