import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: {
    request: vi.fn((path: string) =>
      Promise.resolve(
        path.includes('/secrets/') ? { data: { token: btoa('secret-token') } } : { spec: {} }
      )
    ),
  },
  K8s: { useCluster: () => 'cluster-a' },
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Resource: {},
  SectionBox: () => null,
}));

vi.mock('./VirtualMachineExport', () => ({ default: {} }));

import { DownloadAccess } from './Details';

describe('DownloadAccess', () => {
  it('masks the token, offers --cacert and copies the real command', async () => {
    const writeText = vi.fn();
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <DownloadAccess
        serviceName="virt-export-vm-a"
        namespace="tenant-a"
        tokenSecretRef="export-token-vm-a"
        cert="-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"
        volumes={[
          {
            name: 'disk-a',
            formats: [
              {
                format: 'raw',
                url: 'https://virt-export-vm-a.tenant-a.svc/volumes/disk-a/disk.img',
              },
            ],
          },
        ]}
      />
    );
    await waitFor(() =>
      expect(screen.getAllByText(/x-kubevirt-export-token/).length).toBeGreaterThan(0)
    );
    expect(document.body).not.toHaveTextContent('secret-token');
    const [verified, insecure] = screen.getAllByTestId('curl-command');
    expect(verified).toHaveTextContent('--cacert');
    expect(verified).not.toHaveTextContent(' -k');
    expect(insecure).toHaveTextContent('curl -k');
    expect(screen.getByText(/Fallback, insecure/)).toBeInTheDocument();

    fireEvent.click(verified.parentElement!.querySelector('button')!);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('secret-token'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('--cacert'));
  });
});
