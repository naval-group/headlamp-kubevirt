import { useEffect, useState } from 'react';
import { getNetworkBindingPlugins, subscribeToFeatureGates } from '../utils/featureGates';

/**
 * Names of the network binding plugins registered in the KubeVirt CR
 * (spec.configuration.network.binding), e.g. "ovs" or "vhostuser". Updates with the KubeVirt CR.
 */
export default function useNetworkBindingPlugins(): string[] {
  const [plugins, setPlugins] = useState(() => getNetworkBindingPlugins());

  useEffect(() => {
    setPlugins(getNetworkBindingPlugins());
    return subscribeToFeatureGates(() => setPlugins(getNetworkBindingPlugins()));
  }, []);

  return plugins;
}
