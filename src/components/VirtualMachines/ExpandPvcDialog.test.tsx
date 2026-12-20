import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExpandPvcDialog, { formatStorage } from './ExpandPvcDialog';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: {
    request: vi.fn((url: string) =>
      Promise.resolve(
        url.includes('/storageclasses/')
          ? { allowVolumeExpansion: true }
          : {
              // CDI writes the request in bytes: 75Gi
              spec: {
                resources: { requests: { storage: '80530636800' } },
                storageClassName: 'nfs',
              },
              status: { capacity: { storage: '75Gi' } },
            }
      )
    ),
  },
}));
vi.mock('notistack', () => ({ useSnackbar: () => ({ enqueueSnackbar: vi.fn() }) }));

describe('formatStorage', () => {
  it('shows byte sizes in binary units', () => {
    expect(formatStorage('80530636800')).toBe('75Gi');
    expect(formatStorage('40265318400')).toBe('37.5Gi');
    expect(formatStorage('75Gi')).toBe('75Gi');
    expect(formatStorage('1024Gi')).toBe('1Ti');
    expect(formatStorage('500')).toBe('500');
    expect(formatStorage('n/a')).toBe('n/a');
    expect(formatStorage(undefined)).toBe('');
  });
});

describe('ExpandPvcDialog', () => {
  it('shows a byte-sized PVC in Gi and starts without an error', async () => {
    render(
      <ExpandPvcDialog
        open
        namespace="tenant-a"
        pvcName="vm-a-disk"
        diskName="vm-a-disk"
        onClose={() => {}}
      />
    );
    const size = await screen.findByLabelText('New size');
    expect(size).toHaveValue('75Gi');
    expect(screen.queryByText(/80530636800/)).not.toBeInTheDocument();
    expect(screen.queryByText(/disks can only grow/)).not.toBeInTheDocument();
    expect(screen.getByText(/Larger than 75Gi, e.g. 85Gi/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand' })).toBeDisabled();

    fireEvent.change(size, { target: { value: '70Gi' } });
    expect(screen.getByText('Must be larger than 75Gi: disks can only grow')).toBeInTheDocument();
    fireEvent.change(size, { target: { value: '100Gi' } });
    expect(screen.getByRole('button', { name: 'Expand' })).toBeEnabled();
    expect(vi.mocked(ApiProxy.request)).toHaveBeenCalled();
  });
});
