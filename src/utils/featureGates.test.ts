import {
  areFeatureGatesReliable,
  isFeatureGateEnabled,
  memoryDumpGates,
  updateFeatureGates,
} from './featureGates';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
}));

vi.mock('@kinvolk/headlamp-plugin/lib/components/common', () => ({
  SectionBox: () => null,
}));

describe('isFeatureGateEnabled', () => {
  afterEach(() => updateFeatureGates([], [], null));

  it('uses version-specific default states', () => {
    updateFeatureGates([], [], '1.9.0');

    expect(isFeatureGateEnabled('Snapshot')).toBe(true);
    expect(isFeatureGateEnabled('VMExport')).toBe(true);
    expect(isFeatureGateEnabled('VMStatsCollector')).toBe(false);
  });

  it('honors explicit disable and enable precedence', () => {
    updateFeatureGates([], ['RebootPolicy'], '1.9.0');
    expect(isFeatureGateEnabled('RebootPolicy')).toBe(false);

    updateFeatureGates(['RebootPolicy'], ['RebootPolicy'], '1.9.0');
    expect(isFeatureGateEnabled('RebootPolicy')).toBe(true);
  });

  it('keeps unknown gates opt-in only', () => {
    updateFeatureGates([], [], '1.9.0');
    expect(isFeatureGateEnabled('CustomGate')).toBe(false);

    updateFeatureGates(['CustomGate'], [], '1.9.0');
    expect(isFeatureGateEnabled('CustomGate')).toBe(true);
  });

  it('does not infer default states without a version', () => {
    updateFeatureGates([], [], null);
    expect(isFeatureGateEnabled('Snapshot')).toBe(false);

    updateFeatureGates(['Snapshot'], [], null);
    expect(isFeatureGateEnabled('Snapshot')).toBe(true);
  });
});

describe('areFeatureGatesReliable', () => {
  afterEach(() => updateFeatureGates([], [], null));

  it('is reliable once a KubeVirt version was resolved', () => {
    updateFeatureGates([], [], '1.8.4');
    expect(areFeatureGatesReliable()).toBe(true);
  });

  it('is unreliable when the version is unknown (CR unreadable/empty)', () => {
    updateFeatureGates([], [], null);
    expect(areFeatureGatesReliable()).toBe(false);
  });
});

describe('memoryDumpGates', () => {
  afterEach(() => updateFeatureGates([], [], null));

  it('1.10+: UtilityVolumes, on by default (Beta) unless disabled', () => {
    updateFeatureGates(['DeclarativeHotplugVolumes'], [], 'v1.10.0');
    expect(memoryDumpGates()).toEqual({ enabled: true, gates: ['UtilityVolumes'] });
    updateFeatureGates(['HotplugVolumes'], ['UtilityVolumes'], 'v1.10.0');
    expect(memoryDumpGates().enabled).toBe(false);
  });

  it('1.6-1.9: DeclarativeHotplugVolumes or HotplugVolumes', () => {
    updateFeatureGates(['DeclarativeHotplugVolumes'], [], 'v1.8.2');
    expect(memoryDumpGates().enabled).toBe(true);
    updateFeatureGates(['HotplugVolumes'], [], 'v1.7.0');
    expect(memoryDumpGates().enabled).toBe(true);
    updateFeatureGates([], [], 'v1.8.2');
    expect(memoryDumpGates()).toEqual({
      enabled: false,
      gates: ['DeclarativeHotplugVolumes', 'HotplugVolumes'],
    });
    // Beta from 1.9: on by default
    updateFeatureGates([], [], 'v1.9.1');
    expect(memoryDumpGates().enabled).toBe(true);
  });

  it('before 1.6: HotplugVolumes only', () => {
    updateFeatureGates(['DeclarativeHotplugVolumes'], [], 'v1.5.2');
    expect(memoryDumpGates()).toEqual({ enabled: false, gates: ['HotplugVolumes'] });
  });
});
