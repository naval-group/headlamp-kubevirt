import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CloneDialog from './CloneDialog';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn().mockResolvedValue({}) },
}));

// Stable reference, like the real notistack hook, so callbacks are not recreated every render.
const enqueueSnackbar = vi.fn();
vi.mock('notistack', () => ({
  useSnackbar: () => ({ enqueueSnackbar }),
}));

vi.mock('../../utils/kubevirtVersion', () => ({
  isKubeVirt18OrNewer: () => true,
}));

const request = ApiProxy.request as unknown as ReturnType<typeof vi.fn>;

const CLONES_PATH = '/apis/clone.kubevirt.io/v1beta1/namespaces/tenant-a/virtualmachineclones';
const VM_PATH = '/apis/kubevirt.io/v1/namespaces/tenant-a/virtualmachines/';
const notFound = () => Object.assign(new Error('404'), { status: 404 });
const postedClone = () => {
  const call = request.mock.calls.find(([, opts]) => opts?.method === 'POST');
  return call ? JSON.parse(call[1].body) : undefined;
};

/** Target VM lookups answer `target`; everything else succeeds. */
function mockTarget(target: () => unknown) {
  request.mockImplementation(async (path: string) => {
    if (path.startsWith(VM_PATH)) return target();
    return {};
  });
}

function startClone(name: string) {
  render(<CloneDialog open onClose={vi.fn()} vmName="vm-a" namespace="tenant-a" />);
  fireEvent.change(screen.getByLabelText(/Target VM Name/i), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Clone' }));
}

describe('CloneDialog', () => {
  beforeEach(() => {
    request.mockReset();
    enqueueSnackbar.mockReset();
  });

  it('sends volumeNamePolicy when "Predictable volume names" is checked', async () => {
    mockTarget(() => {
      throw notFound();
    });
    render(<CloneDialog open onClose={vi.fn()} vmName="vm-a" namespace="tenant-a" />);

    fireEvent.click(screen.getByText('Predictable volume names'));
    fireEvent.click(screen.getByRole('button', { name: 'Clone' }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/apis/clone.kubevirt.io/v1beta1/namespaces/tenant-a/virtualmachineclones',
        expect.objectContaining({ method: 'POST' })
      )
    );
    const body = JSON.parse(
      request.mock.calls.find(([, opts]) => opts?.method === 'POST')![1].body
    );
    expect(body.spec.volumeNamePolicy).toBe('PrefixTargetName');
  });

  it('does not clone to a VM name that is already taken', async () => {
    mockTarget(() => ({ metadata: { name: 'vm-b' } }));
    startClone('vm-b');

    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringContaining('already exists'),
        expect.objectContaining({ variant: 'error' })
      )
    );
    expect(request).toHaveBeenCalledWith(`${VM_PATH}vm-b`);
    expect(postedClone()).toBeUndefined();
  });

  it('clones when the target name is free', async () => {
    mockTarget(() => {
      throw notFound();
    });
    startClone('vm-b');

    await waitFor(() => expect(postedClone()).toBeDefined());
    expect(request).toHaveBeenCalledWith(CLONES_PATH, expect.objectContaining({ method: 'POST' }));
    expect(postedClone().spec.target.name).toBe('vm-b');
  });

  it('blocks the clone when the target check fails for another reason', async () => {
    mockTarget(() => {
      throw Object.assign(new Error('403'), { status: 403 });
    });
    startClone('vm-b');

    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringContaining('Could not check'),
        expect.objectContaining({ variant: 'error' })
      )
    );
    expect(postedClone()).toBeUndefined();
  });
});
