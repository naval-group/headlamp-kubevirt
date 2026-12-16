import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { filesystemOverhead } from '../../hooks/usePvcSizes';
import PvcSizeText, { isExpanded } from './PvcSizeText';

describe('PvcSizeText', () => {
  it('shows the DataVolume size when the PVC is unknown', () => {
    render(<PvcSizeText dvSize="30Gi" />);
    expect(screen.getByText('30Gi')).toBeInTheDocument();
  });

  it('shows the PVC capacity and the original size after an expansion', () => {
    render(
      <PvcSizeText dvSize="30Gi" pvc={{ requested: '75Gi', capacity: '80Gi', overhead: 0.25 }} />
    );
    expect(screen.getByText(/80Gi/)).toBeInTheDocument();
    expect(screen.getByText(/created 30Gi/)).toBeInTheDocument();
  });

  it('shows the requested size while the PVC is still growing', () => {
    render(
      <PvcSizeText
        dvSize="30Gi"
        pvc={{ requested: '75Gi', capacity: '37.5Gi', resizing: 'Resizing' }}
      />
    );
    expect(screen.getByText(/75Gi/)).toBeInTheDocument();
    expect(screen.getByText(/resizing/)).toBeInTheDocument();
  });

  it('a PVC only larger because of CDI filesystem overhead is not expanded', () => {
    // CDI created a 30Gi disk as a 37.5Gi PVC (25% overhead), as it does on NFS
    expect(isExpanded('30Gi', { requested: '40265318400', overhead: 0.25 })).toBe(false);
    expect(isExpanded('30Gi', { requested: '75Gi', overhead: 0.25 })).toBe(true);
    // Block volume: no overhead
    expect(isExpanded('30Gi', { requested: '30Gi', overhead: 0 })).toBe(false);
    expect(isExpanded('30Gi', { requested: '31Gi', overhead: 0 })).toBe(true);
    // Overhead unknown, or no PVC: never labelled
    expect(isExpanded('30Gi', { requested: '75Gi' })).toBe(false);
    expect(isExpanded('30Gi', undefined)).toBe(false);
  });

  it('reads the overhead of the storage class, else the global one', () => {
    const status = { global: '0.06', storageClass: { nfs: '0.25' } };
    expect(filesystemOverhead(status, 'nfs')).toBe(0.25);
    expect(filesystemOverhead(status, 'nvme')).toBe(0.06);
    expect(filesystemOverhead(undefined, 'nfs')).toBeUndefined();
  });
});
