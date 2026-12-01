import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(() => Promise.resolve({ items: [] })) },
}));
vi.mock('../../utils/trustedNamespaces', () => ({
  TRUSTED_CONFIG_NAMESPACES: ['kubevirt', 'monitoring', 'headlamp'],
  getTrustedConfigNamespaces: () => Promise.resolve(['kubevirt', 'monitoring', 'headlamp']),
}));
const saveMetricsEndpoint = vi.fn();
const testMetricsEndpoint = vi.fn(() => Promise.resolve({ ok: true, count: 3 }));
vi.mock('../../utils/metricsEndpoint', () => ({
  useMetricsEndpoint: () => ({ baseUrl: '', orgId: '', source: 'none', available: false }),
  saveMetricsEndpoint: (...args: unknown[]) => saveMetricsEndpoint(...args),
  testMetricsEndpoint: (...args: unknown[]) => testMetricsEndpoint(...(args as [])),
  clearMetricsEndpoint: vi.fn(),
}));
const promUrl = '/api/v1/namespaces/monitoring/services/prometheus:9090/proxy';
vi.mock('../../utils/prometheus', () => ({
  MONITORING_NAMESPACES: ['monitoring'],
  discoverPrometheus: () =>
    Promise.resolve({
      installed: true,
      available: true,
      baseUrl: promUrl,
      namespace: 'monitoring',
      serviceName: 'prometheus',
    }),
}));

import MetricsEndpointConfig from './MetricsEndpointConfig';

describe('MetricsEndpointConfig auto-detect', () => {
  it('shows the detected endpoint as a suggestion and only uses it once confirmed', async () => {
    render(<MetricsEndpointConfig />);

    fireEvent.click(screen.getByRole('button', { name: /Auto-Detect/ }));
    await screen.findByText(promUrl);
    expect(screen.getByText('monitoring')).toBeInTheDocument();
    // Not applied yet: no URL to save, nothing tested or saved
    expect(screen.getByRole('button', { name: /Save to Browser/ })).toBeDisabled();
    expect(testMetricsEndpoint).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Use this endpoint' }));
    await waitFor(() => expect(screen.getByLabelText('Endpoint URL')).toHaveValue(promUrl));
    expect(testMetricsEndpoint).toHaveBeenCalledWith(promUrl);
    expect(saveMetricsEndpoint).not.toHaveBeenCalled();
  });
});
