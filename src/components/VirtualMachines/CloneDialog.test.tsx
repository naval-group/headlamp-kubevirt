import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

describe('CloneDialog', () => {
  it('sends volumeNamePolicy when "Predictable volume names" is checked', async () => {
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
});
