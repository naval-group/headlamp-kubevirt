import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const request = vi.fn(async (url: string): Promise<any> => {
  const query = decodeURIComponent(url.split('query=')[1].split('&')[0]);
  if (query.includes('memory_usable_bytes')) return { data: { result: [] } };
  return { data: { result: [{ values: [[1000, '4']] }] } };
});
const endpoint = { available: true, baseUrl: 'http://prom', request };
vi.mock('../../utils/metricsEndpoint', () => ({ useMetricsEndpoint: () => endpoint }));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  LineChart: ({ data }: any) => <pre data-testid="chart">{JSON.stringify(data)}</pre>,
  CartesianGrid: () => null,
  Legend: () => null,
  Line: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));
vi.mock('../VirtualMachines/VirtualMachine', () => ({ default: class {} }));

import MetricsDashboardTab from './MetricsDashboardTab';

const vmi = (): any => ({ status: { currentCPUTopology: { sockets: 2, cores: 1, threads: 1 } } });
const instancetypeVm: any = {
  spec: { instancetype: { name: 'u1.large' }, template: { spec: { domain: {} } } },
};

describe('MetricsDashboardTab', () => {
  it('does not refetch all queries when the VMI object is re-polled', async () => {
    request.mockClear();
    const { rerender } = render(
      <MetricsDashboardTab vmName="vm-a" namespace="tenant-a" vmiData={vmi()} />
    );
    await waitFor(() => expect(screen.getAllByTestId('chart').length).toBeGreaterThan(0));
    const calls = request.mock.calls.length;
    expect(calls).toBe(15);

    // Parent polls the VMI every 10 s: new object, same content.
    rerender(<MetricsDashboardTab vmName="vm-a" namespace="tenant-a" vmiData={vmi()} />);
    rerender(<MetricsDashboardTab vmName="vm-a" namespace="tenant-a" vmiData={vmi()} />);
    await new Promise(r => setTimeout(r, 50));
    expect(request.mock.calls.length).toBe(calls);
  });

  it('shows memory used as unknown when usable bytes are missing', async () => {
    render(<MetricsDashboardTab vmName="vm-a" namespace="tenant-a" vmiData={vmi()} />);
    await waitFor(() => expect(screen.getAllByTestId('chart').length).toBeGreaterThan(0));
    const memChart = screen
      .getAllByTestId('chart')
      .map(c => JSON.parse(c.textContent || '[]'))
      .find(d => d[0] && 'total' in d[0]);
    expect(memChart[0]).toMatchObject({ used: null, total: 4 });
  });

  it('does not assume 1 vCPU when the count is unknown (instancetype VM)', async () => {
    request.mockClear();
    render(
      <MetricsDashboardTab
        vmName="vm-a"
        namespace="tenant-a"
        vmiData={null}
        vmItem={{ spec: instancetypeVm.spec } as any}
      />
    );
    await waitFor(() => expect(screen.getByText('N/A (vCPU count unknown)')).toBeInTheDocument());
    const queries = request.mock.calls.map(c => decodeURIComponent(String(c[0])));
    expect(queries.some(q => q.includes('vcpu_seconds_total'))).toBe(false);
  });
});
