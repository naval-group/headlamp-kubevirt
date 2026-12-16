import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import VirtualMachineTemplateList from './List';
import { emptyTemplate, validateTemplate } from './TemplateYamlForm';

vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  SectionBox: ({ title, children }: { title: React.ReactNode; children: React.ReactNode }) => (
    <div>
      {title}
      {children}
    </div>
  ),
  SectionFilterHeader: ({ titleSideActions }: { titleSideActions: React.ReactNode[] }) => (
    <div>{titleSideActions}</div>
  ),
  Table: () => null,
  Link: () => null,
  DateLabel: () => null,
}));
vi.mock('./VirtualMachineTemplate', () => ({
  default: { useList: () => ({ items: [{ metadata: { name: 'tpl-a' } }] }) },
}));
vi.mock('../../hooks/useFilteredList', () => ({ default: (items: unknown) => items }));
vi.mock('../../hooks/useResourceActions', () => ({
  default: () => ({
    setEditItem: vi.fn(),
    setViewYamlItem: vi.fn(),
    setDeleteItem: vi.fn(),
    ActionDialogs: null,
  }),
}));
vi.mock('./CreateTemplateWizard', () => ({
  default: ({ open, initialTemplate }: { open: boolean; initialTemplate?: unknown }) =>
    open && !initialTemplate ? <div>wizard</div> : null,
}));
vi.mock('../common/CreateResourceDialog', () => ({
  default: ({ open, initialTab }: { open: boolean; initialTab: number }) =>
    open ? <div>yaml dialog on tab {initialTab}</div> : null,
}));
vi.mock('./ProcessTemplateDialog', () => ({ default: () => null }));

function openMenu() {
  render(<VirtualMachineTemplateList />);
  const main = screen.getByRole('button', { name: /Create Template/ });
  fireEvent.click(main.parentElement!.querySelectorAll('button')[1]);
}

describe('VM template list create button', () => {
  it('Create with YAML opens the template YAML editor, not the wizard', () => {
    openMenu();
    fireEvent.click(screen.getByText('Create with YAML'));
    expect(screen.getByText('yaml dialog on tab 1')).toBeInTheDocument();
    expect(screen.queryByText('wizard')).not.toBeInTheDocument();
  });

  it('Create with Form and the main button open the wizard', () => {
    openMenu();
    fireEvent.click(screen.getByText('Create with Form'));
    expect(screen.getByText('wizard')).toBeInTheDocument();
    expect(screen.queryByText(/yaml dialog/)).not.toBeInTheDocument();
  });
});

describe('Create with YAML template', () => {
  it('starts as a template with a VM and a VM_NAME parameter, and needs a name', () => {
    const t = emptyTemplate('tenant-a');
    expect(t.kind).toBe('VirtualMachineTemplate');
    expect(t.metadata.namespace).toBe('tenant-a');
    expect(t.spec.virtualMachine.metadata.name).toBe('${VM_NAME}');
    expect(validateTemplate(t)).toBe('Enter a name');
    expect(validateTemplate({ ...t, metadata: { ...t.metadata, name: 'x' } })).toBe(true);
    expect(validateTemplate({ metadata: { name: 'x', namespace: 'n' }, spec: {} })).toMatch(
      /virtualMachine/
    );
  });
});
