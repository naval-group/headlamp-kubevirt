import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RestoreDialog from './RestoreDialog';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
}));

vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

const enqueueSnackbar = vi.fn();
vi.mock('notistack', () => ({
  useSnackbar: () => ({ enqueueSnackbar }),
}));

vi.mock('../../utils/kubevirtVersion', () => ({
  isKubeVirt18OrNewer: () => true,
}));

const request = ApiProxy.request as unknown as ReturnType<typeof vi.fn>;

const VM_PATH = '/apis/kubevirt.io/v1/namespaces/tenant-a/virtualmachines/';
const RESTORES_PATH =
  '/apis/snapshot.kubevirt.io/v1beta1/namespaces/tenant-a/virtualmachinerestores';

function notFound() {
  return Object.assign(new Error('404 not found'), { status: 404 });
}

function renderDialog() {
  return render(
    <RestoreDialog
      open
      onClose={vi.fn()}
      snapshotName="snap-a"
      vmName="vm-a"
      namespace="tenant-a"
    />
  );
}

function postedRestore() {
  const post = request.mock.calls.find(
    ([path, opts]) => path === RESTORES_PATH && opts?.method === 'POST'
  );
  return post ? JSON.parse(post[1].body) : undefined;
}

function chooseNewVm() {
  fireEvent.click(screen.getAllByRole('radio')[1]);
}

describe('RestoreDialog', () => {
  beforeEach(() => {
    request.mockReset();
    enqueueSnackbar.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends volumeRestorePolicy when "Predictable volume names" is checked', async () => {
    request.mockResolvedValue({});
    renderDialog();

    fireEvent.click(screen.getByText('Predictable volume names'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() => expect(postedRestore()).toBeDefined());
    expect(postedRestore().spec.volumeRestorePolicy).toBe('PrefixTargetName');
  });

  it('does not restore to a new VM whose name is already taken', async () => {
    request.mockImplementation(async (path: string) => {
      if (path === `${VM_PATH}vm-a-restored`) return { metadata: { name: 'vm-a-restored' } };
      return {};
    });
    renderDialog();
    chooseNewVm();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringContaining('already exists'),
        expect.objectContaining({ variant: 'error' })
      )
    );
    expect(postedRestore()).toBeUndefined();
  });

  it('restores to a new VM when the name is free', async () => {
    request.mockImplementation(async (path: string) => {
      if (path === `${VM_PATH}vm-a-restored`) throw notFound();
      return {};
    });
    renderDialog();
    chooseNewVm();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() => expect(postedRestore()).toBeDefined());
    expect(postedRestore().spec.target.name).toBe('vm-a-restored');
  });

  it('blocks the restore when the target check fails for another reason', async () => {
    request.mockImplementation(async (path: string) => {
      if (path === `${VM_PATH}vm-a-restored`)
        throw Object.assign(new Error('403'), { status: 403 });
      return {};
    });
    renderDialog();
    chooseNewVm();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalled());
    expect(postedRestore()).toBeUndefined();
  });

  it('reports a poll error as unknown status, not as failure', async () => {
    vi.useFakeTimers();
    request.mockImplementation(async (path: string, opts?: { method?: string }) => {
      if (path === RESTORES_PATH && opts?.method === 'POST') return {};
      throw new Error('network down');
    });
    renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(screen.getByText('Restore status unknown')).toBeInTheDocument();
    expect(screen.getByText(/may still be running/)).toBeInTheDocument();
    expect(screen.queryByText('Restore failed')).not.toBeInTheDocument();
  });

  it('reports the 10-minute timeout as unknown status, not as failure', async () => {
    vi.useFakeTimers();
    request.mockResolvedValue({ status: { conditions: [] } });
    renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600000);
    });

    expect(screen.getByText('Restore status unknown')).toBeInTheDocument();
    expect(screen.queryByText('Restore failed')).not.toBeInTheDocument();
  });
});
