/**
 * VMFormFull - Full-featured VM creation form
 * Converted from CreateVM.tsx to work with CreateResourceDialog
 * Preserves all sections: Network, Advanced, Cloud-Init, SSH, etc.
 */

import { Icon } from '@iconify/react';
import { ApiProxy, K8s } from '@kinvolk/headlamp-plugin/lib';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Divider,
  FormControl,
  FormControlLabel,
  FormLabel,
  Grid,
  IconButton,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useSnackbar } from 'notistack';
import React, { useState } from 'react';
import useFeatureGate from '../../hooks/useFeatureGate';
import useNetworkBindingPlugins from '../../hooks/useNetworkBindingPlugins';
import KubeVirt from '../../kubevirt/KubeVirt';
import { DVTStorageSpec } from '../../types';
import {
  addCdromDrive,
  cdromHotplugAvailable,
  ejectCdromMedia,
  getCdromDrives,
  insertCdromMedia,
  nextCdromName,
  removeCdromDrive,
} from '../../utils/cdrom';
import { useClusterConfig } from '../../utils/clusterConfig';
import { buildRegistryDataVolumeSource } from '../../utils/dataVolumeSource';
import { hasFeature } from '../../utils/kubevirtVersion';
import { withVmDataVolumeNames } from '../../utils/launchTemplate';
import {
  buildNadOptions,
  findNadOption,
  nadListNamespaces,
  parseMultusConfig,
} from '../../utils/nadSelection';
import { parseQuantity } from '../../utils/quantity';
import { TOOLTIPS } from '../../utils/tooltips';
import { withBootDvt, withoutBootSource } from '../../utils/vmBootDvt';
import {
  DEFAULT_USER_DATA_VOLUME,
  findUserDataVolume,
  setDataField,
  withUserData,
} from '../../utils/vmCloudInit';
import {
  FirmwareType,
  readFirmwareType,
  withCpuTopology,
  withEfiPersistent,
  withFirmwareType,
  withNestedVirtualization,
  withPreferenceVcpus,
  withSimpleVcpus,
} from '../../utils/vmCpuFirmware';
import {
  diskSourceChanged,
  diskStorageChanged,
  dvtsAfterRemovingVolume,
  isBootOrCloudInitVolume,
  isCloudInitVolume,
  osDiskName,
  updateDiskDevice,
  volumePvcName,
  withDvtStorage,
} from '../../utils/vmDisks';
import {
  getGuestMemory,
  hugepagesMemoryError,
  MemoryUnit,
  toFormMemory,
  vmMemoryError,
  withGuestMemory,
} from '../../utils/vmMemory';
import {
  bindingFromSelectValue,
  bindingPluginOptions,
  bindingSelectValue,
  buildInterfacesAndNetworks,
  duplicateInterfaceNames,
  NetworkInterface,
  nextInterfaceName,
  PLUGIN_PREFIX,
  pluginLabel,
  readInterfaces,
} from '../../utils/vmNetworks';
import DataSource from '../BootableVolumes/DataSource';
import CopyCodeBlock from '../common/CopyCodeBlock';
import InfoTooltip from '../common/InfoTooltip';
import MandatoryTextField, { mandatoryFieldSx } from '../common/MandatoryTextField';
import CatalogButton from '../DataImportCrons/CatalogButton';
import ImageCatalogPicker, { CatalogSelection } from '../DataImportCrons/ImageCatalogPicker';
import VirtualMachineClusterInstanceType from '../InstanceTypes/VirtualMachineClusterInstanceType';
import NetworkAttachmentDefinition from '../NetworkAttachmentDefinitions/NetworkAttachmentDefinition';
import VirtualMachineClusterPreference from '../Preferences/VirtualMachineClusterPreference';
import CdromMediaDialog, { CdromMediaOption } from './CdromMediaDialog';
import ExpandPvcDialog from './ExpandPvcDialog';
import type { VMArchitecture } from './vmArchitecture';
import {
  DEFAULT_VM_ARCHITECTURE,
  getCPUModelsForArchitecture,
  isCPUModelCompatible,
  isMachineTypeCompatible,
  MACHINE_TYPE_OPTIONS,
  supportsCPUModelSelection,
  VM_ARCHITECTURES,
} from './vmArchitecture';

/** Parse a Kubernetes size string (e.g. "30Gi", "500Mi") to bytes for comparison */
function parseSizeToBytes(size: string): number {
  const match = size?.match(/^(\d+(?:\.\d+)?)\s*(Ki|Mi|Gi|Ti|Pi|Ei|k|M|G|T|P|E)?$/i);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  const unit = match[2] || '';
  const multipliers: Record<string, number> = {
    '': 1,
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    Pi: 1024 ** 5,
    Ei: 1024 ** 6,
    k: 1000,
    M: 1000 ** 2,
    G: 1000 ** 3,
    T: 1000 ** 4,
    P: 1000 ** 5,
    E: 1000 ** 6,
  };
  return value * (multipliers[unit] || 1);
}

interface MetadataEntry {
  key: string;
  value: string;
}

interface AdditionalDisk {
  name: string;
  sourceType:
    | 'empty'
    | 'blank'
    | 'containerDisk'
    | 'persistentVolumeClaim'
    | 'snapshot'
    | 'clone'
    | 'dataVolume'
    | 'dataVolumeExisting'
    | 'ephemeral'
    | 'hostDisk'
    | 'configMap'
    | 'secret'
    | 'serviceAccount'
    | 'containerPath';
  sourceDetail?: string;
  sourceNamespace?: string;
  bus: 'virtio' | 'sata' | 'scsi';
  size?: string;
  storageClass?: string;
  accessMode?: 'ReadWriteOnce' | 'ReadWriteMany' | 'ReadOnlyMany';
  volumeMode?: 'Filesystem' | 'Block';
  bootOrder?: number;
  serial?: string;
  isBootable?: boolean;
  preallocation?: boolean;
  // For DataVolume import
  dataVolumeSourceType?: 'http' | 'registry' | 'blank' | 'upload';
  dataVolumeUrl?: string;
  /** The device kind of an existing disk: the form keeps it (a lun stays a lun) */
  deviceKind?: 'disk' | 'lun' | 'cdrom';
  /** The DataVolume the disk's volume uses, if any */
  dataVolumeName?: string;
  /** Its template's source is one the form cannot edit (DataSource, s3, gcs, imageio, vddk...) */
  unknownSource?: boolean;
}

interface NodeSelectorEntry {
  key: string;
  value: string;
}

interface Toleration {
  key: string;
  value: string;
  effect: 'NoSchedule' | 'PreferNoSchedule' | 'NoExecute';
  operator?: 'Equal' | 'Exists';
}

interface AffinityRule {
  type: 'nodeAffinity' | 'podAffinity' | 'podAntiAffinity';
  condition: 'required' | 'preferred';
  weight?: number;
  nodeLabels?: Array<{ key: string; operator: string; values: string[] }>;
  nodeFields?: Array<{ key: string; operator: string; values: string[] }>;
  topologyKey?: string;
  podLabels?: Array<{ key: string; operator: string; values: string[] }>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Permissive record type for building Kubernetes resource objects with deep nesting */
type KubeResourceBuilder = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

interface VMFormFullProps {
  resource: KubeResourceBuilder;
  onChange: (resource: KubeResourceBuilder) => void;
  editMode?: boolean;
  /** Shown instead of the default helper text and locks the namespace field (e.g. editing a template) */
  namespaceLockedReason?: string;
  showErrors?: boolean;
}

/** Label on DataSources / boot volumes naming the preference to use with them. */
const DEFAULT_PREFERENCE_LABEL = 'instancetype.kubevirt.io/default-preference';

export default function VMFormFull({
  resource,
  onChange,
  editMode = false,
  namespaceLockedReason,
  showErrors = false,
}: VMFormFullProps) {
  const { enqueueSnackbar } = useSnackbar();

  // Fetch available resources
  const { items: dataSources } = DataSource.useList();
  const { items: instanceTypes } = VirtualMachineClusterInstanceType.useList();
  const { items: clusterPreferences } = VirtualMachineClusterPreference.useList();
  const selectedPreference =
    resource.spec?.preference?.kind !== 'VirtualMachinePreference' &&
    resource.spec?.preference?.name
      ? clusterPreferences?.find(p => p.getName() === resource.spec.preference.name)
      : undefined;
  const { items: kubeVirtConfigs } = KubeVirt.useList();

  // Filter cluster-provided instance types
  const clusterInstanceTypes = instanceTypes?.filter(it => it.isClusterProvided()) || [];
  const kvConfig = kubeVirtConfigs?.[0];
  const vmArchitecture =
    resource.spec?.template?.spec?.architecture || kvConfig?.getDefaultArchitecture() || '';

  // Parse current values from resource
  const name = resource.metadata?.name || '';
  const namespace = resource.metadata?.namespace || 'default';

  // Labels and Annotations
  // Use local state for UI arrays (labels, annotations, etc.) to support empty entries
  const [labels, setLabels] = React.useState<Array<{ key: string; value: string }>>([]);
  const [annotations, setAnnotations] = React.useState<Array<{ key: string; value: string }>>([]);

  // Initialize from resource when it changes
  React.useEffect(() => {
    const labelObj = resource.metadata?.labels || {};
    const labelEntries = Object.entries(labelObj).map(([key, value]) => ({
      key,
      value: String(value),
    }));
    setLabels(labelEntries.length > 0 ? labelEntries : []);
  }, [resource.metadata?.labels]);

  React.useEffect(() => {
    const annotationObj = resource.metadata?.annotations || {};
    const annotationEntries = Object.entries(annotationObj).map(([key, value]) => ({
      key,
      value: String(value),
    }));
    setAnnotations(annotationEntries.length > 0 ? annotationEntries : []);
  }, [resource.metadata?.annotations]);

  // Keep boot volume entries in sync with dataVolumeTemplates and VM name.
  // This useEffect ensures that whenever a boot source is selected or the VM
  // name changes, the matching volume and disk entries are always present and
  // correctly named — regardless of the order the user fills in the form.
  React.useEffect(() => {
    // Editing an existing VM: its DataVolumes already exist under their current names, so the
    // boot volume must not be renamed or re-added (that would clone a new OS disk on save)
    if (editMode) return;
    const dvts = resource.spec?.dataVolumeTemplates;
    if (!dvts?.length) return;

    // Only act on the boot source DVT (identified by sourceRef or name ending in -boot-volume).
    // User-added DataVolume disks use `source` and should not be touched.
    const bootDvtIndex = dvts.findIndex(
      (d: KubeResourceBuilder) => d.spec?.sourceRef || d.metadata?.name?.endsWith('-boot-volume')
    );
    if (bootDvtIndex === -1) return;

    const vmName = resource.metadata?.name || '';
    const expectedBootName = `${vmName}-boot-volume`;
    const currentDvtName = dvts[bootDvtIndex].metadata?.name;
    const volumes = resource.spec?.template?.spec?.volumes || [];
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];

    const dvtNeedsRename = currentDvtName !== expectedBootName;
    const hasCorrectVolume = volumes.some(
      (v: KubeResourceBuilder) => v.dataVolume?.name === expectedBootName
    );
    const hasCorrectDisk = disks.some((d: KubeResourceBuilder) => d.name === expectedBootName);

    if (!dvtNeedsRename && hasCorrectVolume && hasCorrectDisk) return;

    // A volume already uses the boot DVT under its current name (e.g. a VM copied with "Launch
    // more like this"): rename the DVT and point that volume at the new name; keep its disk.
    // The form's own boot volume and disk ("<old name>-boot-volume") are renamed with the DVT.
    const referencing = volumes.findIndex(
      (v: KubeResourceBuilder) => currentDvtName && v.dataVolume?.name === currentDvtName
    );
    if (referencing !== -1 && dvtNeedsRename) {
      const renamedDvts = [...dvts];
      renamedDvts[bootDvtIndex] = {
        ...dvts[bootDvtIndex],
        metadata: { ...dvts[bootDvtIndex].metadata, name: expectedBootName },
      };
      const oldVolumeName: string = volumes[referencing].name || '';
      const ownVolume = oldVolumeName.endsWith('-boot-volume');
      const renamedVolumes = volumes.map((v: KubeResourceBuilder, i: number) =>
        i === referencing
          ? {
              ...v,
              ...(ownVolume ? { name: expectedBootName } : {}),
              dataVolume: { ...v.dataVolume, name: expectedBootName },
            }
          : v
      );
      const renamedDisks = ownVolume
        ? disks.map((d: KubeResourceBuilder) =>
            d.name === oldVolumeName ? { ...d, name: expectedBootName } : d
          )
        : disks;
      onChange({
        ...resource,
        spec: {
          ...resource.spec,
          dataVolumeTemplates: renamedDvts,
          template: {
            ...resource.spec?.template,
            spec: {
              ...resource.spec?.template?.spec,
              domain: {
                ...resource.spec?.template?.spec?.domain,
                devices: { ...resource.spec?.template?.spec?.domain?.devices, disks: renamedDisks },
              },
              volumes: renamedVolumes,
            },
          },
        },
      });
      return;
    }
    if (referencing !== -1) return;

    // Remove any stale boot-volume entries
    const filteredVolumes = volumes.filter(
      (v: KubeResourceBuilder) => !v.dataVolume || !v.dataVolume.name?.endsWith('-boot-volume')
    );
    const filteredDisks = disks.filter(
      (d: KubeResourceBuilder) => !d.name?.endsWith('-boot-volume')
    );

    // Update only the boot DVT in the array, preserving other DVTs
    const newDvts = [...dvts];
    if (dvtNeedsRename) {
      newDvts[bootDvtIndex] = {
        ...dvts[bootDvtIndex],
        metadata: { ...dvts[bootDvtIndex].metadata, name: expectedBootName },
      };
    }

    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        dataVolumeTemplates: newDvts,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                disks: [{ name: expectedBootName, disk: { bus: 'virtio' } }, ...filteredDisks],
              },
            },
            volumes: [
              { name: expectedBootName, dataVolume: { name: expectedBootName } },
              ...filteredVolumes,
            ],
          },
        },
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource.metadata?.name, resource.spec?.dataVolumeTemplates]);

  // Parse more state from resource
  // Detect boot source type from existing DVT
  const bootDvt = resource.spec?.dataVolumeTemplates?.find(
    (d: KubeResourceBuilder) => d.spec?.sourceRef || d.metadata?.name?.endsWith('-boot-volume')
  );
  const bootSourceId = bootDvt?.spec?.sourceRef?.name || '';
  const derivedBootSourceType: string = bootDvt
    ? bootDvt.spec?.sourceRef
      ? 'dataSource'
      : bootDvt.spec?.source?.registry
      ? 'registry'
      : bootDvt.spec?.source?.http
      ? 'http'
      : bootDvt.spec?.source?.pvc
      ? 'pvc'
      : bootDvt.spec?.source?.s3
      ? 's3'
      : bootDvt.spec?.source?.upload
      ? 'upload'
      : bootDvt.spec?.source?.blank
      ? 'blank'
      : ''
    : '';
  // Local state to track boot source type selection (needed for dataSource
  // where the DVT doesn't exist until a DataSource is actually picked)
  const [bootSourceTypeOverride, setBootSourceTypeOverride] = React.useState('');
  const bootSourceType = bootSourceTypeOverride || derivedBootSourceType;
  const [bootCatalogOpen, setBootCatalogOpen] = useState(false);

  const handleBootCatalogSelect = (selection: CatalogSelection) => {
    if (selection.sourceType === 'http' && selection.httpUrl) {
      setBootSourceTypeOverride('http');
      handleBootDvtUpdate({ source: { http: { url: selection.httpUrl } } }, selection.storageSize);
    } else {
      setBootSourceTypeOverride('registry');
      handleBootDvtUpdate(
        buildRegistryDataVolumeSource(selection.registryUrl, vmArchitecture),
        selection.storageSize
      );
    }
  };

  const resourceMode = resource.spec?.instancetype ? 'instanceType' : 'custom';
  const selectedInstanceTypeName = resource.spec?.instancetype?.name || '';
  const selectedInstanceType =
    clusterInstanceTypes.find(it => it.getName() === selectedInstanceTypeName) || null;

  // SSH Key from resource
  // eslint-disable-next-line no-unused-vars
  const sshKey =
    resource.spec?.template?.spec?.accessCredentials?.[0]?.sshPublicKey?.source?.secret
      ?.secretName || '';

  // Run strategy
  // eslint-disable-next-line no-unused-vars
  const runStrategyValue = resource.spec?.runStrategy || 'Always';

  // Custom CPU/Memory
  // Simple mode shows the total vCPUs (cores x sockets x threads), which is what the VM gets
  const vmCpu = resource.spec?.template?.spec?.domain?.cpu;
  const customCpu =
    vmCpu?.cores || vmCpu?.sockets || vmCpu?.threads
      ? String((vmCpu.cores || 1) * (vmCpu.sockets || 1) * (vmCpu.threads || 1))
      : '2';
  // Guest memory: memory.guest (older VMs: resources.requests/limits.memory)
  const guestMemory = getGuestMemory(resource.spec?.template?.spec?.domain);
  const customMemoryForm = toFormMemory(guestMemory);
  const customMemory = customMemoryForm?.value ?? '';
  const customMemoryUnit: MemoryUnit = customMemoryForm?.unit ?? 'Gi';

  // Advanced CPU topology
  const cpuTopology = resource.spec?.template?.spec?.domain?.cpu;
  const useAdvancedTopology = !!(cpuTopology?.sockets || cpuTopology?.threads);
  const cpuCores = cpuTopology?.cores?.toString() || '1';
  const cpuSockets = cpuTopology?.sockets?.toString() || '1';
  const cpuThreads = cpuTopology?.threads?.toString() || '1';

  // Network interfaces from resource, each paired with the network of the same name
  const currentNetworkInterfaces: NetworkInterface[] = React.useMemo(
    () => readInterfaces(resource.spec?.template?.spec),
    [resource.spec?.template?.spec]
  );
  const duplicateNames = duplicateInterfaceNames(currentNetworkInterfaces);

  // Run strategy
  const runStrategy = resource.spec?.runStrategy || 'Always';

  // Reboot policy (1.8+)
  const [rebootPolicy, setRebootPolicy] = useState<'Reboot' | 'Terminate'>(
    resource.spec?.template?.spec?.domain?.rebootPolicy || 'Reboot'
  );

  // Parse additional disks from resource (excluding special boot volumes like cloudinitdisk and rootdisk)
  const currentAdditionalDisks: AdditionalDisk[] = React.useMemo(() => {
    const volumes = resource.spec?.template?.spec?.volumes || [];
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];

    // CD-ROM drives are listed separately (editing them as disks would turn them into disks)
    const cdromNames = new Set(
      disks
        .filter((d: KubeResourceBuilder) => d.cdrom !== undefined)
        .map((d: KubeResourceBuilder) => d.name)
    );

    // Parse volumes, excluding the ones shown in the boot, cloud-init and CD-ROM sections.
    // Editing a VM there is no boot section: every disk is listed, the OS disk too
    const dvtsForBoot = resource.spec?.dataVolumeTemplates || [];
    const additionalVolumes = volumes.filter(
      (v: KubeResourceBuilder) =>
        !cdromNames.has(v.name) &&
        (editMode ? !isCloudInitVolume(v) : !isBootOrCloudInitVolume(v, dvtsForBoot))
    );

    return additionalVolumes.map((vol: KubeResourceBuilder) => {
      const diskDevice = disks.find((d: KubeResourceBuilder) => d.name === vol.name);
      // KubeVirt's default bus: sata for a CD-ROM, scsi for a LUN, virtio for a disk
      const bus =
        diskDevice?.disk?.bus ||
        diskDevice?.lun?.bus ||
        diskDevice?.cdrom?.bus ||
        (diskDevice?.cdrom ? 'sata' : diskDevice?.lun ? 'scsi' : 'virtio');

      // Determine source type from volume structure
      let sourceType: AdditionalDisk['sourceType'] = 'empty';
      let sourceDetail: string | undefined;
      let sourceNamespace: string | undefined;
      let dataVolumeSourceType: AdditionalDisk['dataVolumeSourceType'];
      let dataVolumeUrl: string | undefined;
      let dvtSize: string | undefined;
      let dvtStorageClass: string | undefined;
      let dvtAccessMode: AdditionalDisk['accessMode'];
      let dvtVolumeMode: AdditionalDisk['volumeMode'];
      let dvtPreallocation: boolean | undefined;
      let unknownSource = false;

      if (vol.configMap) {
        sourceType = 'configMap';
        sourceDetail = vol.configMap.name;
      } else if (vol.secret) {
        sourceType = 'secret';
        sourceDetail = vol.secret.secretName;
      } else if (vol.serviceAccount) {
        sourceType = 'serviceAccount';
        sourceDetail = vol.serviceAccount.serviceAccountName;
      } else if (vol.containerDisk) {
        sourceType = 'containerDisk';
        sourceDetail = vol.containerDisk.image;
      } else if (vol.persistentVolumeClaim) {
        sourceType = 'persistentVolumeClaim';
        sourceDetail = vol.persistentVolumeClaim.claimName;
      } else if (vol.dataVolume) {
        // Look up DVT to get import details for rehydration
        const dvt = (resource.spec?.dataVolumeTemplates || []).find(
          (d: KubeResourceBuilder) => d.metadata?.name === vol.dataVolume.name
        );
        // No DataVolumeTemplate: the volume uses an existing DataVolume by name
        sourceType = dvt ? 'dataVolume' : 'dataVolumeExisting';
        sourceDetail = vol.dataVolume.name;
        const src = dvt?.spec?.source;
        if (src?.pvc) {
          // Read clone and snapshot sources back as the form wrote them
          sourceType = 'clone';
          sourceDetail = src.pvc.name;
          sourceNamespace = src.pvc.namespace;
        } else if (src?.snapshot) {
          sourceType = 'snapshot';
          sourceDetail = src.snapshot.name;
          sourceNamespace = src.snapshot.namespace;
        } else if (src?.http) {
          dataVolumeSourceType = 'http';
          dataVolumeUrl = src.http.url;
        } else if (src?.registry) {
          dataVolumeSourceType = 'registry';
          dataVolumeUrl = src.registry.url;
        } else if (src?.blank) {
          dataVolumeSourceType = 'blank';
        } else if (src?.upload) {
          dataVolumeSourceType = 'upload';
        } else if (dvt) {
          unknownSource = true;
        }
        if (dvt) {
          // Get storage details from DVT
          // Older DataVolumes use spec.pvc instead of spec.storage
          const dvtStorage = dvt.spec?.storage || dvt.spec?.pvc;
          dvtSize = dvtStorage?.resources?.requests?.storage;
          dvtStorageClass = dvtStorage?.storageClassName;
          dvtAccessMode = dvtStorage?.accessModes?.[0];
          dvtVolumeMode = dvtStorage?.volumeMode;
          dvtPreallocation = dvt.spec?.preallocation;
        }
      } else if (vol.ephemeral) {
        sourceType = 'ephemeral';
        sourceDetail = vol.ephemeral.persistentVolumeClaim?.claimName;
      } else if (vol.hostDisk) {
        sourceType = 'hostDisk';
        sourceDetail = vol.hostDisk.path;
      } else if (vol.containerPath) {
        sourceType = 'containerPath';
        sourceDetail = vol.containerPath.path;
      } else if (vol.emptyDisk) {
        sourceType = 'empty';
      }

      // volumeMode: from the DataVolumeTemplate (unset = StorageProfile default), else a serial
      // means Block
      const volumeMode = dvtVolumeMode || (diskDevice?.serial ? ('Block' as const) : undefined);
      const serial = diskDevice?.serial;

      return {
        name: vol.name,
        sourceType,
        sourceDetail,
        sourceNamespace,
        bus,
        volumeMode,
        serial,
        bootOrder: diskDevice?.bootOrder,
        accessMode: dvtAccessMode,
        size: dvtSize || vol.emptyDisk?.capacity || '10Gi',
        storageClass: dvtStorageClass,
        preallocation: dvtPreallocation,
        dataVolumeSourceType,
        dataVolumeUrl,
        deviceKind: diskDevice?.lun ? 'lun' : diskDevice?.cdrom ? 'cdrom' : 'disk',
        dataVolumeName: vol.dataVolume?.name,
        unknownSource,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource.spec?.template?.spec, resource.spec?.dataVolumeTemplates]);

  // Parse scheduling configuration - use local state for UI
  const [currentNodeSelectors, setCurrentNodeSelectors] = React.useState<NodeSelectorEntry[]>([]);
  const [currentTolerations, setCurrentTolerations] = React.useState<Toleration[]>([]);
  const [currentAffinityRules, setCurrentAffinityRules] = React.useState<AffinityRule[]>([]);

  // Initialize node selectors from resource
  React.useEffect(() => {
    const selectorObj = resource.spec?.template?.spec?.nodeSelector || {};
    const entries = Object.entries(selectorObj).map(([key, value]) => ({
      key,
      value: String(value),
    }));
    setCurrentNodeSelectors(entries);
  }, [resource.spec?.template?.spec?.nodeSelector]);

  // Initialize tolerations from resource
  React.useEffect(() => {
    const tolerations = resource.spec?.template?.spec?.tolerations || [];
    setCurrentTolerations(tolerations);
  }, [resource.spec?.template?.spec?.tolerations]);

  // Initialize affinity rules from resource
  React.useEffect(() => {
    const affinity = resource.spec?.template?.spec?.affinity;
    if (!affinity) {
      setCurrentAffinityRules([]);
      return;
    }

    const rules: AffinityRule[] = [];

    // Parse nodeAffinity
    if (affinity.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution) {
      const required = affinity.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution;
      required.nodeSelectorTerms?.forEach((term: KubeResourceBuilder) => {
        if (term.matchExpressions) {
          rules.push({
            type: 'nodeAffinity',
            condition: 'required',
            nodeLabels: term.matchExpressions.map((exp: KubeResourceBuilder) => ({
              key: exp.key,
              operator: exp.operator,
              values: exp.values || [],
            })),
          });
        }
      });
    }

    if (affinity.nodeAffinity?.preferredDuringSchedulingIgnoredDuringExecution) {
      const preferred = affinity.nodeAffinity.preferredDuringSchedulingIgnoredDuringExecution;
      preferred.forEach((pref: KubeResourceBuilder) => {
        if (pref.preference?.matchExpressions) {
          rules.push({
            type: 'nodeAffinity',
            condition: 'preferred',
            weight: pref.weight,
            nodeLabels: pref.preference.matchExpressions.map((exp: KubeResourceBuilder) => ({
              key: exp.key,
              operator: exp.operator,
              values: exp.values || [],
            })),
          });
        }
      });
    }

    // Parse podAffinity
    if (affinity.podAffinity?.requiredDuringSchedulingIgnoredDuringExecution) {
      const required = affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution;
      required.forEach((term: KubeResourceBuilder) => {
        rules.push({
          type: 'podAffinity',
          condition: 'required',
          topologyKey: term.topologyKey,
          podLabels:
            term.labelSelector?.matchExpressions?.map((exp: KubeResourceBuilder) => ({
              key: exp.key,
              operator: exp.operator,
              values: exp.values || [],
            })) || [],
        });
      });
    }

    if (affinity.podAffinity?.preferredDuringSchedulingIgnoredDuringExecution) {
      const preferred = affinity.podAffinity.preferredDuringSchedulingIgnoredDuringExecution;
      preferred.forEach((pref: KubeResourceBuilder) => {
        rules.push({
          type: 'podAffinity',
          condition: 'preferred',
          weight: pref.weight,
          topologyKey: pref.podAffinityTerm.topologyKey,
          podLabels:
            pref.podAffinityTerm.labelSelector?.matchExpressions?.map(
              (exp: KubeResourceBuilder) => ({
                key: exp.key,
                operator: exp.operator,
                values: exp.values || [],
              })
            ) || [],
        });
      });
    }

    // Parse podAntiAffinity
    if (affinity.podAntiAffinity?.requiredDuringSchedulingIgnoredDuringExecution) {
      const required = affinity.podAntiAffinity.requiredDuringSchedulingIgnoredDuringExecution;
      required.forEach((term: KubeResourceBuilder) => {
        rules.push({
          type: 'podAntiAffinity',
          condition: 'required',
          topologyKey: term.topologyKey,
          podLabels:
            term.labelSelector?.matchExpressions?.map((exp: KubeResourceBuilder) => ({
              key: exp.key,
              operator: exp.operator,
              values: exp.values || [],
            })) || [],
        });
      });
    }

    if (affinity.podAntiAffinity?.preferredDuringSchedulingIgnoredDuringExecution) {
      const preferred = affinity.podAntiAffinity.preferredDuringSchedulingIgnoredDuringExecution;
      preferred.forEach((pref: KubeResourceBuilder) => {
        rules.push({
          type: 'podAntiAffinity',
          condition: 'preferred',
          weight: pref.weight,
          topologyKey: pref.podAffinityTerm.topologyKey,
          podLabels:
            pref.podAffinityTerm.labelSelector?.matchExpressions?.map(
              (exp: KubeResourceBuilder) => ({
                key: exp.key,
                operator: exp.operator,
                values: exp.values || [],
              })
            ) || [],
        });
      });
    }

    setCurrentAffinityRules(rules);
  }, [resource.spec?.template?.spec?.affinity]);

  const enableLiveMigrate = resource.spec?.template?.spec?.evictionStrategy === 'LiveMigrate';

  // Parse advanced details (Virtual Hardware + User Data)
  const architecture =
    (resource.spec?.template?.spec?.architecture as VMArchitecture | undefined) ||
    DEFAULT_VM_ARCHITECTURE;
  const firmwareType = readFirmwareType(resource.spec?.template?.spec?.domain?.firmware);
  const cpuModel = resource.spec?.template?.spec?.domain?.cpu?.model || '';
  const enableNestedVirtualization =
    resource.spec?.template?.spec?.domain?.cpu?.features?.some(
      (f: KubeResourceBuilder) =>
        (f.name === 'vmx' || f.name === 'svm') && f.policy !== 'disable' && f.policy !== 'forbid'
    ) || false;
  const machineType = resource.spec?.template?.spec?.domain?.machine?.type || '';
  const machineTypeOptions = MACHINE_TYPE_OPTIONS[architecture];
  const enableAcpi = resource.spec?.template?.spec?.domain?.features?.acpi?.enabled !== false;
  const enableTPM = !!resource.spec?.template?.spec?.domain?.devices?.tpm;
  const enableEfiPersistent =
    !!resource.spec?.template?.spec?.domain?.firmware?.bootloader?.efi?.persistent;
  const isUefi = firmwareType !== 'bios';
  const hugepages = resource.spec?.template?.spec?.domain?.memory?.hugepages?.pageSize || '';
  const memoryHugepagesError = hugepagesMemoryError(guestMemory, hugepages);
  // Same check as the dialog's Save (validateVM), so what the form shows is what blocks saving
  const memoryError = vmMemoryError(resource.spec?.template?.spec?.domain);
  const timezone = resource.spec?.template?.spec?.domain?.clock?.timezone || '';

  // Performance
  const devices = resource.spec?.template?.spec?.domain?.devices;
  const enableBlockMultiQueue = !!devices?.blockMultiQueue;
  const enableNetMultiQueue = !!devices?.networkInterfaceMultiqueue;
  const ioThreadsPolicy = resource.spec?.template?.spec?.domain?.ioThreadsPolicy || '';

  // Devices
  const enableSound = !!devices?.sound;
  const enableWatchdog = !!devices?.watchdog;
  const watchdogAction = devices?.watchdog?.action || 'reset';
  const enableRng = !!devices?.rng;
  const enablePanicDevice = !!(devices?.panicDevices?.length > 0);
  const enableDownwardMetrics = !!devices?.downwardMetrics;

  // Security
  // smm: {} means on (enabled defaults to true)
  const smmFeature = resource.spec?.template?.spec?.domain?.features?.smm;
  const enableSmm = !!smmFeature && smmFeature.enabled !== false;

  // Auto-attach (all default to true when absent)
  const autoGraphics = devices?.autoattachGraphicsDevice !== false;
  const autoSerial = devices?.autoattachSerialConsole !== false;
  const autoMemBalloon = devices?.autoattachMemBalloon !== false;
  const autoPodInterface = devices?.autoattachPodInterface !== false;
  const autoVSOCK = devices?.autoattachVSOCK !== false;
  const autoInputDevice = devices?.autoattachInputDevice !== false;

  // Scheduling
  const priorityClassName = resource.spec?.template?.spec?.priorityClassName || '';

  // User Data configuration: the VM's cloud-init NoCloud or ConfigDrive volume (whatever its
  // name). A ConfigDrive is Ignition only when it carries an Ignition config.
  const userDataVolume = findUserDataVolume(resource.spec?.template?.spec?.volumes);
  // The mode is read from the data once, when the form opens, and then only changed by the Mode
  // radio: guessing it from the data on every change would flip the editor while the user edits
  // (e.g. clearing the Ignition text, or moving cloud-init user data to a Secret).
  // 'none': the VM has no user-data volume (e.g. Windows installed from an ISO)
  const [chosenUserDataMode, setChosenUserDataMode] = useState<'none' | 'cloudInit' | 'ignition'>(
    userDataVolume?.mode ?? 'none'
  );
  // Read it again when the user-data volume is replaced from outside the form (the dialog
  // reopened after a save, a template loaded by the wizard, the YAML editor), but not after the
  // form's own edits, whose volume objects are remembered here
  const ownUserDataVolumes = React.useRef(new WeakSet<object>());
  const [modeReadFor, setModeReadFor] = useState<object | undefined>(userDataVolume?.volume);
  /** Volumes with the user-data volume replaced by the form (remembered as the form's own). */
  const ownUserData = (volumes: KubeResourceBuilder[]) => {
    const found = findUserDataVolume(volumes);
    if (found) ownUserDataVolumes.current.add(found.volume);
    return volumes;
  };
  /**
   * Template spec changes for new user-data volumes: the volumes, and a disk for the user-data
   * volume when it has none (a volume without a disk is never attached to the guest).
   */
  const withUserDataVolumes = (volumes: KubeResourceBuilder[]) => {
    const own = ownUserData(volumes);
    const found = findUserDataVolume(own);
    const domain = resource.spec?.template?.spec?.domain;
    const disks: KubeResourceBuilder[] = domain?.devices?.disks || [];
    if (!found || disks.some(d => d.name === found.volume.name)) return { volumes: own };
    return {
      volumes: own,
      domain: {
        ...domain,
        devices: {
          ...domain?.devices,
          disks: [...disks, { name: found.volume.name, disk: { bus: 'virtio' } }],
        },
      },
    };
  };
  // Ignition is only ever on a ConfigDrive
  const userDataMode =
    userDataVolume?.key === 'cloudInitNoCloud' ? 'cloudInit' : chosenUserDataMode;
  const cloudInitSource =
    userDataVolume && userDataMode === 'cloudInit'
      ? userDataVolume.volume[userDataVolume.key]
      : undefined;
  const ignitionSource =
    userDataVolume && userDataMode === 'ignition'
      ? userDataVolume.volume.cloudInitConfigDrive
      : undefined;

  // Parse Cloud-Init data
  const cloudInitUserData = cloudInitSource?.userData || '';
  const cloudInitUserDataBase64 = cloudInitSource?.userDataBase64 || '';
  const cloudInitNetworkData = cloudInitSource?.networkData || '';
  const cloudInitNetworkDataBase64 = cloudInitSource?.networkDataBase64 || '';
  const cloudInitUserDataSecret = cloudInitSource?.secretRef?.name || '';
  const cloudInitNetworkDataSecret = cloudInitSource?.networkDataSecretRef?.name || '';

  // Parse Ignition data
  const ignitionData = ignitionSource?.userData || '';
  const ignitionDataBase64 = ignitionSource?.userDataBase64 || '';
  const ignitionDataSecret = ignitionSource?.secretRef?.name || '';

  // Local state for UI interactions (disk form, user data types, etc.)
  const [cloudInitUserDataType, setCloudInitUserDataType] = useState<
    'inline' | 'base64' | 'secret'
  >(cloudInitUserDataSecret ? 'secret' : cloudInitUserDataBase64 ? 'base64' : 'inline');
  const [cloudInitNetworkDataType, setCloudInitNetworkDataType] = useState<
    'inline' | 'base64' | 'secret'
  >(cloudInitNetworkDataSecret ? 'secret' : cloudInitNetworkDataBase64 ? 'base64' : 'inline');
  const [ignitionDataType, setIgnitionDataType] = useState<'inline' | 'base64' | 'secret'>(
    ignitionDataSecret ? 'secret' : ignitionDataBase64 ? 'base64' : 'inline'
  );
  /** Set the inline/base64/Secret choices from a user-data source (when another one is shown). */
  function resetDataTypes(source: KubeResourceBuilder | undefined) {
    const userType = source?.secretRef ? 'secret' : source?.userDataBase64 ? 'base64' : 'inline';
    setCloudInitUserDataType(userType);
    setIgnitionDataType(userType);
    setCloudInitNetworkDataType(
      source?.networkDataSecretRef ? 'secret' : source?.networkDataBase64 ? 'base64' : 'inline'
    );
  }
  // A user-data volume replaced from outside the form: read its mode and data types again
  if (userDataVolume?.volume !== modeReadFor) {
    setModeReadFor(userDataVolume?.volume);
    if (!userDataVolume) {
      // The volume is gone (removed with "None", or by the YAML editor): nothing to edit
      setChosenUserDataMode('none');
    } else if (!ownUserDataVolumes.current.has(userDataVolume.volume)) {
      setChosenUserDataMode(userDataVolume.mode);
      resetDataTypes(userDataVolume.volume[userDataVolume.key]);
    }
  }
  const [showDiskForm, setShowDiskForm] = useState(false);
  // CD-ROM drives
  const cdromDrives = getCdromDrives(resource.spec?.template?.spec);
  const cdromHotplug = cdromHotplugAvailable();
  const [cdromDialog, setCdromDialog] = useState<
    { mode: 'add' } | { mode: 'insert'; drive: string } | null
  >(null);
  const [cdromName, setCdromName] = useState('');
  const [cdromError, setCdromError] = useState<string | null>(null);
  const cdromUsedClaims: string[] = (resource.spec?.template?.spec?.volumes || [])
    .map((v: KubeResourceBuilder) => v.dataVolume?.name || v.persistentVolumeClaim?.claimName)
    .filter(Boolean);
  const confirmCdrom = (media: CdromMediaOption | null) => {
    if (!cdromDialog) return;
    try {
      if (cdromDialog.mode === 'add') {
        onChange(addCdromDrive(resource, cdromName.trim(), media || undefined));
      } else if (media) {
        onChange(insertCdromMedia(resource, cdromDialog.drive, media));
      }
      setCdromDialog(null);
    } catch (err) {
      setCdromError(err instanceof Error ? err.message : String(err));
    }
  };
  const [diskEditIndex, setDiskEditIndex] = useState<number | null>(null);
  const [diskFormData, setDiskFormData] = useState<AdditionalDisk>({
    name: '',
    sourceType: 'empty',
    bus: 'virtio',
    size: '10Gi',
    storageClass: '',
    // Unset: CDI takes access and volume mode from the storage class's StorageProfile
    accessMode: undefined,
    volumeMode: undefined,
    isBootable: false,
    preallocation: false,
  });

  // Fetch namespaces, configmaps, secrets, nodes, etc.
  const [namespaces, setNamespaces] = useState<string[]>(['default']);
  const [configMaps, setConfigMaps] = useState<string[]>([]);
  const [secrets, setSecrets] = useState<string[]>([]);
  const [serviceAccounts, setServiceAccounts] = useState<string[]>([]);
  const [pvcs, setPvcs] = useState<string[]>([]);
  // Size of each PVC in the namespace (capacity, else requested): an existing disk's real size
  const [pvcSizes, setPvcSizes] = useState<Record<string, string>>({});
  const [storageClasses, setStorageClasses] = useState<string[]>([]);
  const [volumeSnapshots, setVolumeSnapshots] = useState<string[]>([]);
  const [dataVolumes, setDataVolumes] = useState<string[]>([]);
  // The DataVolumes the VM used when the form opened (fallback when they cannot be listed)
  const initialDvNames = React.useRef<Set<string>>(
    new Set(
      (resource.spec?.template?.spec?.volumes || [])
        .map((v: KubeResourceBuilder) => v.dataVolume?.name)
        .filter(Boolean)
    )
  );
  // Whether the namespace's DataVolumes and PVCs were listed (null until both answered)
  const [dvListed, setDvListed] = useState<boolean | null>(null);
  const [pvcListed, setPvcListed] = useState<boolean | null>(null);
  const [nodeLabels, setNodeLabels] = useState<string[]>([]); // Available node label keys
  const [cpuModelsByArchitecture, setCpuModelsByArchitecture] = useState<
    Record<VMArchitecture, string[]>
  >({ amd64: [], arm64: [], s390x: [] });
  const [cpuModelsLoading, setCpuModelsLoading] = useState(true);
  const [cpuModelsError, setCpuModelsError] = useState(false);
  const availableCpuModels = cpuModelsByArchitecture[architecture];
  const currentCpuModelUnavailable =
    !!cpuModel && !isCPUModelCompatible(cpuModel, architecture, availableCpuModels);

  // Fetch permitted host devices from KubeVirt CR for device passthrough
  const permittedPciDevices = kvConfig?.getPciHostDevices() || [];
  const permittedMediatedDevices = kvConfig?.getMediatedDevices() || [];
  const allPermittedDeviceNames = [
    ...permittedPciDevices.map(d => d.resourceName),
    ...permittedMediatedDevices.map(d => d.resourceName),
  ];
  const [newGpu, setNewGpu] = useState({ name: '', deviceName: '' });
  const [newHostDev, setNewHostDev] = useState({ name: '', deviceName: '' });

  // Local state for complex UI interactions
  const [useAdvancedTopologyState, setUseAdvancedTopologyState] = useState(useAdvancedTopology);

  // NADs a VM can use, following the Multus settings mirrored in the cluster-wide ConfigMap
  // headlamp-kubevirt-config: with namespace isolation, the VM's namespace plus the global
  // namespaces; without it, all namespaces (or, if the user may not list NADs cluster-wide,
  // the VM's namespace plus the global namespaces).
  const clusterConfig = useClusterConfig();
  const multusConfig = React.useMemo(
    () => parseMultusConfig(clusterConfig.data),
    [clusterConfig.data]
  );
  // Cluster on which listing NADs in all namespaces was forbidden (per cluster: the user may be
  // allowed on another one)
  const cluster = K8s.useCluster();
  const [nadListForbiddenCluster, setNadListForbiddenCluster] = useState<string | null>(null);
  const nadListAllForbidden = !!cluster && nadListForbiddenCluster === cluster;
  const nadNamespaces = React.useMemo(
    () =>
      clusterConfig.loaded
        ? nadListNamespaces(namespace, multusConfig, nadListAllForbidden)
        : [namespace],
    [clusterConfig.loaded, namespace, multusConfig, nadListAllForbidden]
  );
  const { items: networkAttachmentDefs, errors: nadListErrors } =
    NetworkAttachmentDefinition.useList(nadNamespaces ? { namespace: nadNamespaces } : {});
  React.useEffect(() => {
    if (cluster && !nadNamespaces && nadListErrors?.some(e => e?.status === 403)) {
      setNadListForbiddenCluster(cluster);
    }
  }, [cluster, nadNamespaces, nadListErrors]);
  const nadOptions = React.useMemo(
    () =>
      buildNadOptions(
        (networkAttachmentDefs || []).map(nad => ({
          namespace: nad.getNamespace(),
          name: nad.getName(),
        })),
        namespace,
        currentNetworkInterfaces.map(iface => iface.nadName || '')
      ),
    [networkAttachmentDefs, namespace, currentNetworkInterfaces]
  );

  // Calculate total vCPUs
  const totalVCPUs = useAdvancedTopologyState
    ? parseInt(cpuCores || '1') * parseInt(cpuSockets || '1') * parseInt(cpuThreads || '1')
    : parseInt(customCpu || '1');

  // Feature gates for Alpha/Beta features
  const hostDiskEnabled = useFeatureGate('HostDisk');
  const hostDevicesEnabled = useFeatureGate('HostDevices');
  const vsockEnabled = useFeatureGate('VSOCK');
  const downwardMetricsEnabled = useFeatureGate('DownwardMetrics');
  const passtBindingEnabled = useFeatureGate('PasstBinding');
  const registeredBindingPlugins = useNetworkBindingPlugins();
  const containerPathEnabled = useFeatureGate('ContainerPathVolumes');

  // Get selected boot source
  const selectedBootSource = dataSources?.find(ds => ds.getName() === bootSourceId);

  // Check if pod networking exists
  const hasPodNetworking = currentNetworkInterfaces.some(iface => iface.type === 'pod');

  React.useEffect(() => {
    let cancelled = false;
    ApiProxy.request('/api/v1/namespaces')
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const nsList = response?.items?.map(
            (ns: { metadata: { name: string } }) => ns.metadata.name
          ) || ['default'];
          setNamespaces(nsList);
        }
      )
      .catch(err => {
        if (cancelled) return;
        console.error('Failed to fetch namespaces:', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch ConfigMaps, Secrets, ServiceAccounts for selected namespace
  React.useEffect(() => {
    if (!namespace) return;
    let cancelled = false;
    // Another namespace: forget the previous namespace's DataVolumes and PVCs until listed again
    setDataVolumes([]);
    setPvcs([]);
    setPvcSizes({});
    setDvListed(null);
    setPvcListed(null);

    // Fetch ConfigMaps
    ApiProxy.request(`/api/v1/namespaces/${namespace}/configmaps`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const cmList =
            response?.items?.map((cm: { metadata: { name: string } }) => cm.metadata.name) || [];
          setConfigMaps(cmList);
        }
      )
      .catch(err => {
        if (!cancelled) console.error('Failed to fetch configmaps:', err);
      });

    // Fetch Secrets
    ApiProxy.request(`/api/v1/namespaces/${namespace}/secrets`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const secretList =
            response?.items?.map((s: { metadata: { name: string } }) => s.metadata.name) || [];
          setSecrets(secretList);
        }
      )
      .catch(err => {
        if (!cancelled) console.error('Failed to fetch secrets:', err);
      });

    // Fetch ServiceAccounts
    ApiProxy.request(`/api/v1/namespaces/${namespace}/serviceaccounts`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const saList =
            response?.items?.map((sa: { metadata: { name: string } }) => sa.metadata.name) || [];
          setServiceAccounts(saList);
        }
      )
      .catch(err => {
        if (!cancelled) console.error('Failed to fetch serviceaccounts:', err);
      });

    // Fetch PVCs
    ApiProxy.request(`/api/v1/namespaces/${namespace}/persistentvolumeclaims`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const pvcList =
            response?.items?.map((pvc: { metadata: { name: string } }) => pvc.metadata.name) || [];
          setPvcs(pvcList);
          const sizes: Record<string, string> = {};
          for (const pvc of (response?.items || []) as KubeResourceBuilder[]) {
            const size =
              pvc.status?.capacity?.storage || pvc.spec?.resources?.requests?.storage || '';
            if (size) sizes[pvc.metadata.name] = size;
          }
          setPvcSizes(sizes);
          setPvcListed(true);
        }
      )
      .catch(err => {
        if (cancelled) return;
        console.error('Failed to fetch pvcs:', err);
        setPvcListed(false);
      });

    // Fetch VolumeSnapshots
    ApiProxy.request(`/apis/snapshot.storage.k8s.io/v1/namespaces/${namespace}/volumesnapshots`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const vsList =
            response?.items?.map((vs: { metadata: { name: string } }) => vs.metadata.name) || [];
          setVolumeSnapshots(vsList);
        }
      )
      .catch(err => {
        if (!cancelled) console.error('Failed to fetch volume snapshots:', err);
      });

    // Fetch DataVolumes
    ApiProxy.request(`/apis/cdi.kubevirt.io/v1beta1/namespaces/${namespace}/datavolumes`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const dvList =
            response?.items?.map((dv: { metadata: { name: string } }) => dv.metadata.name) || [];
          setDataVolumes(dvList);
          setDvListed(true);
        }
      )
      .catch(err => {
        if (cancelled) return;
        console.error('Failed to fetch datavolumes:', err);
        setDvListed(false);
      });

    return () => {
      cancelled = true;
    };
  }, [namespace]);

  // Fetch StorageClasses and Nodes (cluster-wide)
  React.useEffect(() => {
    let cancelled = false;
    ApiProxy.request('/apis/storage.k8s.io/v1/storageclasses')
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const scList =
            response?.items?.map((sc: { metadata: { name: string } }) => sc.metadata.name) || [];
          setStorageClasses(scList);
        }
      )
      .catch(err => {
        if (!cancelled) console.error('Failed to fetch storage classes:', err);
      });

    // Fetch nodes and extract unique label keys
    ApiProxy.request('/api/v1/nodes')
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          if (cancelled) return;
          const nodes = response?.items || [];
          const labelKeysSet = new Set<string>();
          nodes.forEach((node: KubeResourceBuilder) => {
            if (node.metadata?.labels) {
              Object.keys(node.metadata.labels).forEach(key => labelKeysSet.add(key));
            }
          });
          setNodeLabels(Array.from(labelKeysSet).sort());
          setCpuModelsByArchitecture({
            amd64: getCPUModelsForArchitecture(nodes, 'amd64'),
            arm64: getCPUModelsForArchitecture(nodes, 'arm64'),
            s390x: getCPUModelsForArchitecture(nodes, 's390x'),
          });
          setCpuModelsLoading(false);
        }
      )
      .catch(err => {
        if (cancelled) return;
        console.error('Failed to fetch nodes:', err);
        setCpuModelsError(true);
        setCpuModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Helper functions to update resource
  const updateMetadata = (updates: KubeResourceBuilder) => {
    onChange({
      ...resource,
      metadata: {
        ...resource.metadata,
        ...updates,
      },
    });
  };

  const updateSpec = (updates: KubeResourceBuilder) => {
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        ...updates,
      },
    });
  };

  // eslint-disable-next-line no-unused-vars
  const updateTemplate = (updates: KubeResourceBuilder) => {
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          ...updates,
        },
      },
    });
  };

  const updateTemplateSpec = (updates: KubeResourceBuilder) => {
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            ...updates,
          },
        },
      },
    });
  };

  const updateDomain = (updates: KubeResourceBuilder) => {
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              ...updates,
            },
          },
        },
      },
    });
  };

  // eslint-disable-next-line no-unused-vars
  const updateDevices = (updates: KubeResourceBuilder) => {
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                ...updates,
              },
            },
          },
        },
      },
    });
  };

  // Handler functions
  // The VM name the data disks' DataVolumes are named after (the last non-empty name)
  const dataVolumeNameBase = React.useRef<string>(resource.metadata?.name || '');
  const handleNameChange = (value: string) => {
    // The boot volume useEffect below keeps the boot DVT, volume and disk in sync. While
    // creating, the other DVTs named after the VM (e.g. of a "Launch more like this" copy) are
    // renamed too, so two copies of one VM do not share data disks.
    if (!editMode && value) {
      const spec = withVmDataVolumeNames(resource.spec, dataVolumeNameBase.current, value);
      dataVolumeNameBase.current = value;
      if (spec !== resource.spec) {
        onChange({ ...resource, metadata: { ...resource.metadata, name: value }, spec });
        return;
      }
    }
    updateMetadata({ name: value });
  };

  const handleNamespaceChange = (value: string) => {
    updateMetadata({ namespace: value });
  };

  const handleLabelsChange = (newLabels: MetadataEntry[]) => {
    setLabels(newLabels);

    // Only sync valid entries (non-empty keys) to resource
    const validLabels = newLabels.filter(entry => entry.key);
    const labelObj: Record<string, string> = {};
    validLabels.forEach(entry => {
      labelObj[entry.key] = entry.value;
    });
    updateMetadata({ labels: Object.keys(labelObj).length > 0 ? labelObj : undefined });
  };

  const handleAnnotationsChange = (newAnnotations: MetadataEntry[]) => {
    setAnnotations(newAnnotations);

    // Only sync valid entries (non-empty keys) to resource
    const validAnnotations = newAnnotations.filter(entry => entry.key);
    const annotationObj: Record<string, string> = {};
    validAnnotations.forEach(entry => {
      annotationObj[entry.key] = entry.value;
    });
    updateMetadata({
      annotations: Object.keys(annotationObj).length > 0 ? annotationObj : undefined,
    });
  };

  // Boot Source handlers
  const handleBootSourceChange = (sourceName: string) => {
    const source = dataSources?.find(ds => ds.getName() === sourceName);
    if (!source) return;

    const storageClass = source.getStorageClass();
    const storage: DVTStorageSpec = {
      resources: {
        requests: {
          storage: source.getSize(),
        },
      },
    };
    // Only set storageClassName when it's a real value (not the '-' fallback)
    if (storageClass && storageClass !== '-') {
      storage.storageClassName = storageClass;
    }

    const dataVolumeTemplate = {
      metadata: {
        name: `${name}-boot-volume`,
      },
      spec: {
        sourceRef: {
          kind: 'DataSource',
          name: source.getName(),
          namespace: source.getNamespace(),
        },
        storage,
      },
    };

    // The DataSource's default preference (e.g. windows.2k25.virtio) unless one is chosen
    const defaultPreference = source.metadata?.labels?.[DEFAULT_PREFERENCE_LABEL];
    const preference =
      resource.spec?.preference ||
      (defaultPreference && clusterPreferences?.some(p => p.getName() === defaultPreference)
        ? { kind: 'VirtualMachineClusterPreference', name: defaultPreference }
        : undefined);

    // Replace only the boot DVT: the DVTs of disks already added stay. The useEffect above keeps
    // the matching volume/disk entries in sync.
    updateSpec({
      dataVolumeTemplates: withBootDvt(resource.spec?.dataVolumeTemplates, dataVolumeTemplate),
      ...(preference && { preference }),
    });
  };

  const handleBootDvtUpdate = (sourceSpec: KubeResourceBuilder, size?: string) => {
    const dvts = resource.spec?.dataVolumeTemplates || [];
    // Find existing boot DVT or create new
    const bootIdx = dvts.findIndex(
      (d: KubeResourceBuilder) => d.spec?.sourceRef || d.metadata?.name?.endsWith('-boot-volume')
    );

    const storage: DVTStorageSpec = {
      resources: {
        requests: {
          storage: size || '30Gi',
        },
      },
    };

    // Preserve existing storage settings when just changing the source
    if (bootIdx >= 0) {
      const existing = dvts[bootIdx];
      if (existing.spec?.storage?.storageClassName) {
        storage.storageClassName = existing.spec.storage.storageClassName;
      }
      if (existing.spec?.storage?.resources?.requests?.storage) {
        storage.resources.requests.storage = existing.spec.storage.resources.requests.storage;
      }
    }

    const newBootDvt = {
      metadata: {
        name: `${name}-boot-volume`,
      },
      spec: {
        ...sourceSpec,
        storage,
      },
    };

    if (bootIdx >= 0) {
      const newDvts = [...dvts];
      newDvts[bootIdx] = newBootDvt;
      updateSpec({ dataVolumeTemplates: newDvts });
    } else {
      updateSpec({ dataVolumeTemplates: [...dvts, newBootDvt] });
    }
  };

  const clearBootSource = () => {
    // Also removes the boot volume and disk, which would otherwise wait for a DataVolume forever
    onChange({ ...resource, spec: withoutBootSource(resource.spec) });
  };

  // Resource Mode handlers
  const handleResourceModeChange = (mode: 'instanceType' | 'custom') => {
    if (mode === 'instanceType') {
      // Clear custom resources, set placeholder instancetype
      const newSpec = { ...resource.spec };
      if (newSpec.template?.spec?.domain) {
        let domain = { ...newSpec.template.spec.domain };
        delete domain.cpu;
        delete domain.resources;
        domain = withGuestMemory(domain, undefined);
        newSpec.template = {
          ...newSpec.template,
          spec: {
            ...newSpec.template.spec,
            domain,
          },
        };
      }
      // Set empty instancetype placeholder so radio stays selected
      newSpec.instancetype = {
        kind: 'VirtualMachineClusterInstancetype',
        name: '',
      };
      onChange({ ...resource, spec: newSpec });
    } else {
      // Clear instance type and set default custom resources
      const newSpec = { ...resource.spec };
      // The preference (guest OS defaults) is independent of the instance type: keep it
      delete newSpec.instancetype;

      onChange({
        ...resource,
        spec: {
          ...newSpec,
          template: {
            ...newSpec.template,
            spec: {
              ...newSpec.template?.spec,
              domain: {
                ...newSpec.template?.spec?.domain,
                cpu: {
                  cores: 2,
                },
                memory: {
                  ...newSpec.template?.spec?.domain?.memory,
                  guest: '2Gi',
                },
              },
            },
          },
        },
      });
    }
  };

  const handleInstanceTypeChange = (instanceType: VirtualMachineClusterInstanceType | null) => {
    if (instanceType) {
      updateSpec({
        instancetype: {
          kind: 'VirtualMachineClusterInstancetype',
          name: instanceType.getName(),
        },
      });
    } else {
      const newSpec = { ...resource.spec };
      delete newSpec.instancetype;
      onChange({ ...resource, spec: newSpec });
    }
  };

  const handleCustomCpuChange = (value: string) => {
    const cores = parseInt(value);
    if (!isNaN(cores) && cores > 0) {
      // One socket, one thread (or the layout the preference needs); keep model, features,
      // dedicatedCpuPlacement, numa, ...
      const cpu = resource.spec?.template?.spec?.domain?.cpu;
      updateDomain({
        cpu: selectedPreference
          ? withPreferenceVcpus(cpu, cores, selectedPreference.spec?.cpu)
          : withSimpleVcpus(cpu, cores),
      });
    }
  };

  // The domain as loaded (before this edit): withGuestMemory decides which memory request and
  // limit follow the guest memory from it, not from the half-edited value. Taken again when a
  // different VM or a newer copy arrives: the edit dialog can first render the VM it showed
  // last and only then switch to the one being edited.
  const loadedKey = `${resource.metadata?.uid ?? ''}/${resource.metadata?.resourceVersion ?? ''}`;
  const initialDomainRef = React.useRef({
    key: loadedKey,
    domain: resource.spec?.template?.spec?.domain,
  });
  if (initialDomainRef.current.key !== loadedKey) {
    initialDomainRef.current = { key: loadedKey, domain: resource.spec?.template?.spec?.domain };
  }
  // Text in the memory box while it is being edited. The spec only takes whole numbers above 0,
  // so without this the box could not be emptied to type a new value (2 -> "" -> 3 became 23).
  const [memoryDraft, setMemoryDraft] = useState<string | null>(null);
  // Unit shown while editing. Kept fixed while the box has focus: worked out from the saved value
  // it could change mid-typing (1024 MiB is exactly 1 GiB, so the next digit would be in GiB).
  const [memoryUnitDraft, setMemoryUnitDraft] = useState<MemoryUnit | null>(null);
  const shownMemoryUnit: MemoryUnit = memoryUnitDraft ?? customMemoryUnit;

  // Changing the unit keeps the same amount of memory (2 GiB -> 2048 MiB). A value that cannot be
  // shown exactly in the new unit (e.g. 1536 MiB in GiB, or 4G) empties the box for a new value.
  const handleMemoryUnitChange = (unit: MemoryUnit) => {
    setMemoryUnitDraft(unit);
    const bytes = parseQuantity(guestMemory);
    const size = unit === 'Gi' ? 2 ** 30 : 2 ** 20;
    if (bytes && bytes % size === 0) {
      const value = String(bytes / size);
      setMemoryDraft(value);
      handleCustomMemoryChange(value, unit);
    } else {
      setMemoryDraft('');
    }
  };

  const handleCustomMemoryChange = (value: string, unit: MemoryUnit) => {
    const amount = parseInt(value);
    if (!isNaN(amount) && amount > 0) {
      // Replace the whole domain: a request or limit that withGuestMemory removed must go too
      const domain = withGuestMemory(
        resource.spec?.template?.spec?.domain || {},
        `${amount}${unit}`,
        initialDomainRef.current.domain
      );
      onChange({
        ...resource,
        spec: {
          ...resource.spec,
          template: {
            ...resource.spec?.template,
            spec: { ...resource.spec?.template?.spec, domain },
          },
        },
      });
    }
  };

  const handleAdvancedTopologyChange = (cores: string, sockets: string, threads: string) => {
    const coresNum = parseInt(cores);
    const socketsNum = parseInt(sockets);
    const threadsNum = parseInt(threads);

    if (!isNaN(coresNum) && !isNaN(socketsNum) && !isNaN(threadsNum)) {
      updateDomain({
        cpu: withCpuTopology(resource.spec?.template?.spec?.domain?.cpu, {
          cores: coresNum,
          sockets: socketsNum,
          threads: threadsNum,
        }),
      });
    }
  };

  // Network Interface handlers
  const handleNetworkInterfacesChange = (newInterfaces: NetworkInterface[]) => {
    // Edit the VM's own interface/network objects: only what the user changed is replaced, so
    // binding plugins, SR-IOV, PCI address, boot order, ports, ... are kept
    const { interfaces, networks } = buildInterfacesAndNetworks(
      newInterfaces,
      resource.spec?.template?.spec
    );

    // Update both interfaces and networks in a single onChange call
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            networks,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                interfaces,
              },
            },
          },
        },
      },
    });
  };

  const addNetworkInterface = () => {
    const newName = nextInterfaceName(currentNetworkInterfaces);
    const newInterfaces = [
      ...currentNetworkInterfaces,
      {
        name: newName,
        type: 'nad' as const,
        binding: 'bridge' as const,
        bindingLabel: 'bridge',
        model: 'virtio',
      },
    ];
    handleNetworkInterfacesChange(newInterfaces);
  };

  const removeNetworkInterface = (index: number) => {
    const newInterfaces = currentNetworkInterfaces.filter((_, i) => i !== index);
    handleNetworkInterfacesChange(newInterfaces);
  };

  const updateNetworkInterface = (index: number, updates: Partial<NetworkInterface>) => {
    const newInterfaces = currentNetworkInterfaces.map((iface, i) =>
      i === index ? { ...iface, ...updates } : iface
    );
    handleNetworkInterfacesChange(newInterfaces);
  };

  // SSH Key handler
  // eslint-disable-next-line no-unused-vars
  const handleSSHKeyChange = (secretName: string) => {
    if (secretName) {
      updateTemplateSpec({
        accessCredentials: [
          {
            sshPublicKey: {
              source: {
                secret: {
                  secretName,
                },
              },
              propagationMethod: {
                noCloud: {},
              },
            },
          },
        ],
      });
    } else {
      // Remove SSH key
      const newSpec = { ...resource.spec };
      if (newSpec.template?.spec) {
        delete newSpec.template.spec.accessCredentials;
      }
      onChange({ ...resource, spec: newSpec });
    }
  };

  // Run Strategy handler
  const handleRunStrategyChange = (strategy: 'Always' | 'Halted') => {
    updateSpec({ runStrategy: strategy });
  };

  // Reboot Policy handler (1.8+)
  const handleRebootPolicyChange = (policy: 'Reboot' | 'Terminate') => {
    setRebootPolicy(policy);
    updateDomain({ rebootPolicy: policy });
  };

  // Disk management handlers
  const getSourceTypeLabel = (sourceType: AdditionalDisk['sourceType']): string => {
    const labels: Record<AdditionalDisk['sourceType'], string> = {
      empty: 'Empty Disk',
      blank: 'DataVolume (Blank)',
      containerDisk: 'Container Disk',
      persistentVolumeClaim: 'PVC',
      snapshot: 'PVC Snapshot',
      clone: 'Clone PVC',
      dataVolume: 'DataVolume',
      dataVolumeExisting: 'DataVolume (Existing)',
      ephemeral: 'Ephemeral',
      hostDisk: 'Host Disk',
      configMap: 'ConfigMap',
      secret: 'Secret',
      serviceAccount: 'Service Account',
      containerPath: 'Container Path',
    };
    return labels[sourceType] || sourceType;
  };

  const [cloneSourcePvcs, setCloneSourcePvcs] = useState<Record<string, string[]>>({});

  const fetchPvcsForNamespace = (ns: string) => {
    if (cloneSourcePvcs[ns]) return;
    ApiProxy.request(`/api/v1/namespaces/${ns}/persistentvolumeclaims`)
      .then(
        (response: {
          items?: Array<{ metadata: { name: string; labels?: Record<string, string> } }>;
        }) => {
          const pvcList =
            response?.items?.map((pvc: { metadata: { name: string } }) => pvc.metadata.name) || [];
          setCloneSourcePvcs(prev => ({ ...prev, [ns]: pvcList }));
        }
      )
      .catch(err => console.error(`Failed to fetch PVCs for namespace ${ns}:`, err));
  };

  // Auto-fetch resources when disk form opens with certain source types
  React.useEffect(() => {
    if (!showDiskForm) return;

    // Fetch PVCs for clone source type
    if (diskFormData.sourceType === 'clone') {
      const ns = diskFormData.sourceNamespace || namespace;
      fetchPvcsForNamespace(ns);
    }

    // Fetch PVCs for ephemeral source type
    if (diskFormData.sourceType === 'ephemeral') {
      // Ephemeral uses the current namespace's PVCs (already fetched in main useEffect)
    }

    // Initialize dataVolumeSourceType to 'http' for a new import (an existing disk keeps its source)
    if (
      (diskEditIndex === null ||
        currentAdditionalDisks[diskEditIndex]?.sourceType !== 'dataVolume') &&
      diskFormData.sourceType === 'dataVolume' &&
      !diskFormData.dataVolumeSourceType
    ) {
      setDiskFormData(prev => ({ ...prev, dataVolumeSourceType: 'http' }));
    }
  }, [showDiskForm, diskFormData.sourceType, diskFormData.sourceNamespace, namespace]);

  /**
   * Whether a disk name is in use: as a volume name, or as the DataVolume name a new template
   * for it would get ("<vm>-<name>"; a renamed disk keeps its old DataVolume name), in the VM or
   * in the namespace. The disk being edited (`ownVolume`) does not count.
   */
  const diskNameTaken = (
    diskName: string,
    ownVolume?: KubeResourceBuilder,
    checkNamespace = true
  ) => {
    const vols: KubeResourceBuilder[] = resource.spec?.template?.spec?.volumes || [];
    const vmN = resource.metadata?.name || '';
    const dvName = vmN ? `${vmN}-${diskName}` : diskName;
    const ownDv = ownVolume?.dataVolume?.name;
    return (
      vols.some(v => v !== ownVolume && v.name === diskName) ||
      (dvName !== ownDv &&
        (vols.some(v => v.dataVolume?.name === dvName) ||
          (resource.spec?.dataVolumeTemplates || []).some(
            (d: KubeResourceBuilder) => d.metadata?.name === dvName
          ) ||
          // A DataVolume or PVC left in the namespace (e.g. by a removed disk): a template with
          // its name would attach the old data instead of creating a new disk
          (checkNamespace && (dataVolumes.includes(dvName) || pvcs.includes(dvName)))))
    );
  };

  const startAddDisk = () => {
    // First unused disk-<n> (a removed or renamed disk can leave a gap)
    let diskNumber =
      currentAdditionalDisks.filter(
        d => !['configMap', 'secret', 'serviceAccount'].includes(d.sourceType)
      ).length + 1;
    while (diskNameTaken(`disk-${diskNumber}`)) diskNumber++;
    setDiskFormData({
      name: `disk-${diskNumber}`,
      sourceType: 'empty',
      bus: 'virtio',
      size: '10Gi',
      storageClass: selectedBootSource?.getStorageClass() || '',
      accessMode: undefined,
      volumeMode: undefined,
      isBootable: false,
      preallocation: false,
    });
    setDiskEditIndex(null);
    setShowDiskForm(true);
  };

  // Editing a VM: a disk whose DataVolume (or PVC) already exists in the cluster cannot be
  // re-sourced or resized through its template, which KubeVirt only uses to create it.
  const diskHasExistingDataVolume = (disk: AdditionalDisk) => {
    if (!editMode || !disk.dataVolumeName || disk.sourceType === 'dataVolumeExisting') {
      return false;
    }
    // Lists unavailable: assume the DataVolumes of the VM as the form first loaded it exist
    if (!dvListed || !pvcListed) return initialDvNames.current.has(disk.dataVolumeName);
    return dataVolumes.includes(disk.dataVolumeName) || pvcs.includes(disk.dataVolumeName);
  };
  const editedDisk = diskEditIndex !== null ? currentAdditionalDisks[diskEditIndex] : undefined;
  // The disk the VM boots from: listed when editing, its source cannot be changed
  const osDisk = editMode ? osDiskName(resource.spec?.template?.spec) : undefined;
  const editedIsOsDisk = !!editedDisk && editedDisk.name === osDisk;
  const lockDiskStorage =
    !!editedDisk &&
    (diskHasExistingDataVolume(editedDisk) || !!editedDisk.unknownSource || editedIsOsDisk);
  // The existing PVC behind a disk, which can be grown (editing a VM only)
  const diskPvc = (disk: AdditionalDisk | undefined) => {
    if (!editMode || !disk) return undefined;
    const volume = (resource.spec?.template?.spec?.volumes || []).find(
      (v: KubeResourceBuilder) => v.name === disk.name
    );
    const name = volumePvcName(volume);
    return name && pvcs.includes(name) ? name : undefined;
  };
  const editedDiskPvc = diskPvc(editedDisk);
  const [expandPvc, setExpandPvc] = useState<{ pvc: string; disk: string } | null>(null);

  const startEditDisk = (index: number) => {
    setDiskFormData({ ...currentAdditionalDisks[index] });
    setDiskEditIndex(index);
    setShowDiskForm(true);
  };

  const saveDisk = () => {
    if (!diskFormData.name) {
      enqueueSnackbar('Disk name is required', { variant: 'error' });
      return;
    }
    // Another volume or DataVolume with this name (KubeVirt rejects duplicates)
    const editedName = diskEditIndex !== null ? currentAdditionalDisks[diskEditIndex]?.name : null;
    const editedVolume = (resource.spec?.template?.spec?.volumes || []).find(
      (v: KubeResourceBuilder) => editedName !== null && v.name === editedName
    );
    // A new DataVolumeTemplate ("<vm>-<name>") is built for a new disk or a changed source
    const buildsNewDvt =
      ['clone', 'snapshot', 'dataVolume', 'blank'].includes(diskFormData.sourceType) &&
      (diskEditIndex === null ||
        diskSourceChanged(currentAdditionalDisks[diskEditIndex], diskFormData));
    if (
      (diskFormData.name !== editedName || buildsNewDvt) &&
      // The namespace's DataVolumes matter only when a new template is built
      diskNameTaken(diskFormData.name, editedVolume, buildsNewDvt)
    ) {
      enqueueSnackbar(`A disk named "${diskFormData.name}" already exists`, { variant: 'error' });
      return;
    }
    // Names like "root" or "boot" are kept for the OS disk and hidden from this list
    // (creating a VM only: editing one, every disk is listed)
    if (
      !editMode &&
      diskFormData.name !== editedName &&
      isBootOrCloudInitVolume({ name: diskFormData.name })
    ) {
      enqueueSnackbar(`"${diskFormData.name}" is reserved for the OS disk`, { variant: 'error' });
      return;
    }

    const volumes = resource.spec?.template?.spec?.volumes || [];
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];
    const dataVolumeTemplates = resource.spec?.dataVolumeTemplates || [];

    // Check if this source type needs DataVolumeTemplate
    const needsDVT = ['clone', 'snapshot', 'dataVolume', 'blank'].includes(diskFormData.sourceType);

    if (diskEditIndex !== null) {
      // Edit existing disk: change only what was edited in the VM's own objects, in place
      const oldDisk = currentAdditionalDisks[diskEditIndex];
      const oldVolume = volumes.find((v: KubeResourceBuilder) => v.name === oldDisk.name);
      const oldDevice = disks.find((d: KubeResourceBuilder) => d.name === oldDisk.name);
      // Same source: keep the volume and its DataVolumeTemplate, and apply only the size and
      // storage changes to them. A new source rebuilds both.
      const keepVolume = !!oldVolume && !diskSourceChanged(oldDisk, diskFormData);
      let newVolume: KubeResourceBuilder = keepVolume
        ? { ...oldVolume, name: diskFormData.name }
        : buildVolumeFromDiskFormData(diskFormData);
      if (keepVolume && newVolume.emptyDisk && diskFormData.size) {
        newVolume = {
          ...newVolume,
          emptyDisk: { ...newVolume.emptyDisk, capacity: diskFormData.size },
        };
      }
      const newVolumes = volumes.map((v: KubeResourceBuilder) =>
        v.name === oldDisk.name ? newVolume : v
      );
      let newDataVolumeTemplates = dataVolumeTemplates;
      const keptDvName = keepVolume ? oldVolume?.dataVolume?.name : undefined;
      if (
        keptDvName &&
        !diskHasExistingDataVolume(oldDisk) &&
        diskStorageChanged(oldDisk, diskFormData)
      ) {
        // A DataVolume not created yet: its template takes the changed size and storage settings
        newDataVolumeTemplates = dataVolumeTemplates.map((d: KubeResourceBuilder) =>
          d.metadata?.name === keptDvName ? withDvtStorage(d, oldDisk, diskFormData) : d
        );
      }
      if (oldVolume && !keepVolume) {
        newDataVolumeTemplates = dvtsAfterRemovingVolume(oldVolume, volumes, dataVolumeTemplates);
        if (needsDVT) {
          newDataVolumeTemplates = [
            ...newDataVolumeTemplates,
            buildDataVolumeTemplate(diskFormData),
          ];
        }
      }

      const existingFilesystems = resource.spec?.template?.spec?.domain?.devices?.filesystems || [];
      let newDisks = disks;
      let newFilesystems = existingFilesystems;
      if (diskFormData.sourceType === 'containerPath') {
        const { device } = buildDiskDeviceFromDiskFormData(diskFormData);
        newDisks = disks.filter((d: KubeResourceBuilder) => d.name !== oldDisk.name);
        newFilesystems = [
          ...existingFilesystems.filter((f: KubeResourceBuilder) => f.name !== oldDisk.name),
          device,
        ];
      } else {
        // The serial changes only when the user edits it (not with the storage volume mode)
        const serialChanged = (diskFormData.serial || '') !== (oldDisk.serial || '');
        const device = updateDiskDevice(oldDevice, {
          name: diskFormData.name,
          // Only a changed bus is written: an unset bus keeps KubeVirt's default for the kind
          bus: diskFormData.bus !== oldDisk.bus ? diskFormData.bus : undefined,
          serial: serialChanged ? diskFormData.serial || null : undefined,
          bootOrder:
            diskFormData.bootOrder !== oldDisk.bootOrder
              ? diskFormData.bootOrder ?? null
              : undefined,
        });
        const oldFilesystem = existingFilesystems.find(
          (fs: KubeResourceBuilder) => fs.name === oldDisk.name
        );
        if (!oldDevice && oldFilesystem && keepVolume) {
          // Shared with the guest as a filesystem (virtiofs): it stays one, renamed if needed
          newFilesystems = existingFilesystems.map((fs: KubeResourceBuilder) =>
            fs === oldFilesystem ? { ...fs, name: diskFormData.name } : fs
          );
        } else {
          // Keep the disk's position: without bootOrder, disk order decides the boot order
          newDisks = oldDevice
            ? disks.map((d: KubeResourceBuilder) => (d === oldDevice ? device : d))
            : [...disks, device];
          newFilesystems = existingFilesystems.filter(
            (fs: KubeResourceBuilder) => fs.name !== oldDisk.name
          );
        }
      }

      onChange({
        ...resource,
        spec: {
          ...resource.spec,
          dataVolumeTemplates:
            newDataVolumeTemplates.length > 0 ? newDataVolumeTemplates : undefined,
          template: {
            ...resource.spec?.template,
            spec: {
              ...resource.spec?.template?.spec,
              volumes: newVolumes,
              domain: {
                ...resource.spec?.template?.spec?.domain,
                devices: {
                  ...resource.spec?.template?.spec?.domain?.devices,
                  disks: newDisks,
                  filesystems: newFilesystems.length > 0 ? newFilesystems : undefined,
                },
              },
            },
          },
        },
      });
    } else {
      // Add new disk
      const newVolume = buildVolumeFromDiskFormData(diskFormData);
      const { type: deviceType, device: newDiskDevice } =
        buildDiskDeviceFromDiskFormData(diskFormData);

      let newDataVolumeTemplates = dataVolumeTemplates;
      if (needsDVT) {
        const dvt = buildDataVolumeTemplate(diskFormData);
        newDataVolumeTemplates = [...dataVolumeTemplates, dvt];
      }

      const existingFilesystems = resource.spec?.template?.spec?.domain?.devices?.filesystems || [];
      const newDisks = deviceType === 'disk' ? [...disks, newDiskDevice] : disks;
      const newFilesystems =
        deviceType === 'filesystem' ? [...existingFilesystems, newDiskDevice] : existingFilesystems;

      onChange({
        ...resource,
        spec: {
          ...resource.spec,
          ...(newDataVolumeTemplates.length > 0 && { dataVolumeTemplates: newDataVolumeTemplates }),
          template: {
            ...resource.spec?.template,
            spec: {
              ...resource.spec?.template?.spec,
              volumes: [...volumes, newVolume],
              domain: {
                ...resource.spec?.template?.spec?.domain,
                devices: {
                  ...resource.spec?.template?.spec?.domain?.devices,
                  disks: newDisks,
                  ...(newFilesystems.length > 0 && { filesystems: newFilesystems }),
                },
              },
            },
          },
        },
      });
    }

    setShowDiskForm(false);
    setDiskEditIndex(null);
  };

  // Helper to build volume object from disk form data
  const buildVolumeFromDiskFormData = (disk: AdditionalDisk): KubeResourceBuilder => {
    const base = { name: disk.name };

    switch (disk.sourceType) {
      case 'empty':
        return { ...base, emptyDisk: { capacity: disk.size } };
      case 'blank': {
        const vmN = resource.metadata?.name || '';
        return { ...base, dataVolume: { name: vmN ? `${vmN}-${disk.name}` : disk.name } };
      }
      case 'containerDisk':
        return { ...base, containerDisk: { image: disk.sourceDetail } };
      case 'persistentVolumeClaim':
        return { ...base, persistentVolumeClaim: { claimName: disk.sourceDetail } };
      case 'dataVolumeExisting':
        return { ...base, dataVolume: { name: disk.sourceDetail } };
      case 'dataVolume':
      case 'clone':
      case 'snapshot': {
        // These use DataVolumeTemplate — prefix with VM name to avoid collisions
        const vmN2 = resource.metadata?.name || '';
        return { ...base, dataVolume: { name: vmN2 ? `${vmN2}-${disk.name}` : disk.name } };
      }
      case 'configMap':
        return { ...base, configMap: { name: disk.sourceDetail } };
      case 'secret':
        return { ...base, secret: { secretName: disk.sourceDetail } };
      case 'serviceAccount':
        return { ...base, serviceAccount: { serviceAccountName: disk.sourceDetail } };
      case 'ephemeral':
        // Ephemeral uses existing PVC that gets deleted with VM
        return {
          ...base,
          ephemeral: {
            persistentVolumeClaim: {
              claimName: disk.sourceDetail,
            },
          },
        };
      case 'hostDisk':
        return { ...base, hostDisk: { path: disk.sourceDetail || '/tmp', type: 'Disk' } };
      case 'containerPath':
        return { ...base, containerPath: { path: disk.sourceDetail || '/tmp', readOnly: true } };
      default:
        return { ...base, emptyDisk: { capacity: disk.size } };
    }
  };

  // Helper to build DataVolumeTemplate for clone/snapshot/blank
  const buildDataVolumeTemplate = (disk: AdditionalDisk): KubeResourceBuilder => {
    const vmName = resource.metadata?.name || '';
    const dvtName = vmName ? `${vmName}-${disk.name}` : disk.name;
    const base: KubeResourceBuilder = {
      metadata: { name: dvtName },
      spec: {
        storage: {
          resources: {
            requests: {
              storage: disk.size || '10Gi',
            },
          },
          ...(disk.storageClass &&
            disk.storageClass !== '-' && { storageClassName: disk.storageClass }),
          // Unset: CDI fills them from the StorageProfile (spec.storage API)
          ...(disk.accessMode && { accessModes: [disk.accessMode] }),
          ...(disk.volumeMode && { volumeMode: disk.volumeMode }),
        },
      },
    };

    // Add source based on type
    if (disk.sourceType === 'clone') {
      base.spec.source = {
        pvc: {
          name: disk.sourceDetail,
          namespace: disk.sourceNamespace || namespace,
        },
      };
    } else if (disk.sourceType === 'snapshot') {
      base.spec.source = {
        snapshot: {
          name: disk.sourceDetail,
          namespace: disk.sourceNamespace || namespace,
        },
      };
    } else if (disk.sourceType === 'blank') {
      base.spec.source = {
        blank: {},
      };
    } else if (disk.sourceType === 'dataVolume') {
      // Import DataVolume from URL/registry/blank/upload
      const dvSourceType = disk.dataVolumeSourceType || 'blank';

      if (dvSourceType === 'http') {
        base.spec.source = {
          http: {
            url: disk.dataVolumeUrl || '',
          },
        };
      } else if (dvSourceType === 'registry') {
        base.spec.source = {
          registry: {
            url: disk.dataVolumeUrl || '',
          },
        };
      } else if (dvSourceType === 'blank') {
        base.spec.source = {
          blank: {},
        };
      } else if (dvSourceType === 'upload') {
        base.spec.source = {
          upload: {},
        };
      }
    }

    return base;
  };

  // Helper to build disk device object from disk form data
  const buildDiskDeviceFromDiskFormData = (
    disk: AdditionalDisk
  ): { type: 'disk' | 'filesystem'; device: KubeResourceBuilder } => {
    if (disk.sourceType === 'containerPath') {
      return {
        type: 'filesystem',
        device: { name: disk.name, virtiofs: {} },
      };
    }

    const base: KubeResourceBuilder = {
      name: disk.name,
      disk: { bus: disk.bus || 'virtio' },
    };

    // Add serial for Block mode
    if (disk.volumeMode === 'Block' && disk.serial) {
      base.serial = disk.serial;
    }

    // Add bootOrder if specified
    if (disk.bootOrder) {
      base.bootOrder = disk.bootOrder;
    }

    return { type: 'disk', device: base };
  };

  const cancelDiskForm = () => {
    setShowDiskForm(false);
    setDiskEditIndex(null);
  };

  const addSpecialVolume = () => {
    let volumeNumber =
      currentAdditionalDisks.filter(d =>
        ['configMap', 'secret', 'serviceAccount'].includes(d.sourceType)
      ).length + 1;
    // First unused volume-<n> (a removed volume can leave a gap)
    while (diskNameTaken(`volume-${volumeNumber}`, undefined, false)) volumeNumber++;
    const newDiskName = `volume-${volumeNumber}`;

    const volumes = resource.spec?.template?.spec?.volumes || [];
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];

    // Add volume
    const newVolume = {
      name: newDiskName,
      configMap: {
        name: '',
      },
    };

    // Add disk device
    const newDisk = {
      name: newDiskName,
      disk: {
        bus: 'virtio',
      },
    };

    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            volumes: [...volumes, newVolume],
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                disks: [...disks, newDisk],
              },
            },
          },
        },
      },
    });
  };

  const removeDisk = (index: number) => {
    const diskToRemove = currentAdditionalDisks[index];
    const volumes = resource.spec?.template?.spec?.volumes || [];
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];
    const dataVolumeTemplates = resource.spec?.dataVolumeTemplates || [];

    const removedVolume = volumes.find((v: KubeResourceBuilder) => v.name === diskToRemove.name);
    const newVolumes = volumes.filter((v: KubeResourceBuilder) => v.name !== diskToRemove.name);
    const newDisks = disks.filter((d: KubeResourceBuilder) => d.name !== diskToRemove.name);
    const filesystems = resource.spec?.template?.spec?.domain?.devices?.filesystems || [];
    const newFilesystems = filesystems.filter(
      (f: KubeResourceBuilder) => f.name !== diskToRemove.name
    );
    // Also remove its dataVolumeTemplate: matched by the DataVolume the volume uses (e.g.
    // "<vm>-<disk>"), not by the disk name, and only if no other volume uses it
    const newDvts = removedVolume
      ? dvtsAfterRemovingVolume(removedVolume, volumes, dataVolumeTemplates)
      : dataVolumeTemplates;

    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        ...(newDvts.length > 0
          ? { dataVolumeTemplates: newDvts }
          : { dataVolumeTemplates: undefined }),
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            volumes: newVolumes,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                disks: newDisks,
                filesystems: newFilesystems.length > 0 ? newFilesystems : undefined,
              },
            },
          },
        },
      },
    });
  };

  const updateDisk = (index: number, updates: Partial<AdditionalDisk>) => {
    const diskToUpdate = currentAdditionalDisks[index];
    const volumes = resource.spec?.template?.spec?.volumes || [];
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];

    // Handle sourceType or sourceDetail changes in volumes
    const newVolumes = volumes.map((v: KubeResourceBuilder) => {
      if (v.name !== diskToUpdate.name) return v;

      // Update based on source type
      const newSourceType = updates.sourceType ?? diskToUpdate.sourceType;
      const newSourceDetail = updates.sourceDetail ?? diskToUpdate.sourceDetail;

      if (newSourceType === 'configMap') {
        return {
          name: v.name,
          configMap: {
            name: newSourceDetail ?? '',
          },
        };
      } else if (newSourceType === 'secret') {
        return {
          name: v.name,
          secret: {
            secretName: newSourceDetail ?? '',
          },
        };
      } else if (newSourceType === 'serviceAccount') {
        return {
          name: v.name,
          serviceAccount: {
            serviceAccountName: newSourceDetail ?? '',
          },
        };
      }

      return v;
    });

    // Handle disk device updates (volumeMode, serial, bus): keep every other device field
    const newDisks = disks.map((d: KubeResourceBuilder) => {
      if (d.name !== diskToUpdate.name) return d;
      const newVolumeMode = updates.volumeMode ?? diskToUpdate.volumeMode ?? 'Filesystem';
      return updateDiskDevice(d, {
        name: d.name,
        bus: updates.bus,
        serial:
          newVolumeMode === 'Filesystem'
            ? null
            : updates.serial !== undefined
            ? updates.serial || null
            : undefined,
      });
    });

    // Update both volumes and disks in one onChange
    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            volumes: newVolumes,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                disks: newDisks,
              },
            },
          },
        },
      },
    });
  };

  // Scheduling handlers
  const handleNodeSelectorsChange = (selectors: NodeSelectorEntry[]) => {
    setCurrentNodeSelectors(selectors);

    // Only sync to resource if there are valid entries (non-empty keys)
    const validSelectors = selectors.filter(s => s.key);
    if (validSelectors.length === 0) {
      updateTemplateSpec({ nodeSelector: undefined });
    } else {
      const selectorObj: Record<string, string> = {};
      validSelectors.forEach(entry => {
        selectorObj[entry.key] = entry.value;
      });
      updateTemplateSpec({ nodeSelector: selectorObj });
    }
  };

  const handleTolerationsChange = (tolerations: Toleration[]) => {
    setCurrentTolerations(tolerations);
    updateTemplateSpec({ tolerations: tolerations.length > 0 ? tolerations : undefined });
  };

  const handleAffinityChange = (rules: AffinityRule[]) => {
    setCurrentAffinityRules(rules);
    if (rules.length === 0) {
      updateTemplateSpec({ affinity: undefined });
      return;
    }

    const affinity: KubeResourceBuilder = {};

    // Group rules by type and condition
    const nodeAffinityRequired = rules.filter(
      r => r.type === 'nodeAffinity' && r.condition === 'required'
    );
    const nodeAffinityPreferred = rules.filter(
      r => r.type === 'nodeAffinity' && r.condition === 'preferred'
    );
    const podAffinityRequired = rules.filter(
      r => r.type === 'podAffinity' && r.condition === 'required'
    );
    const podAffinityPreferred = rules.filter(
      r => r.type === 'podAffinity' && r.condition === 'preferred'
    );
    const podAntiAffinityRequired = rules.filter(
      r => r.type === 'podAntiAffinity' && r.condition === 'required'
    );
    const podAntiAffinityPreferred = rules.filter(
      r => r.type === 'podAntiAffinity' && r.condition === 'preferred'
    );

    // Build nodeAffinity
    if (nodeAffinityRequired.length > 0 || nodeAffinityPreferred.length > 0) {
      affinity.nodeAffinity = {};

      if (nodeAffinityRequired.length > 0) {
        affinity.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution = {
          nodeSelectorTerms: nodeAffinityRequired.map(rule => ({
            matchExpressions: (rule.nodeLabels || []).map(label => ({
              key: label.key,
              operator: label.operator,
              values: label.values,
            })),
          })),
        };
      }

      if (nodeAffinityPreferred.length > 0) {
        affinity.nodeAffinity.preferredDuringSchedulingIgnoredDuringExecution =
          nodeAffinityPreferred.map(rule => ({
            weight: rule.weight || 1,
            preference: {
              matchExpressions: (rule.nodeLabels || []).map(label => ({
                key: label.key,
                operator: label.operator,
                values: label.values,
              })),
            },
          }));
      }
    }

    // Build podAffinity
    if (podAffinityRequired.length > 0 || podAffinityPreferred.length > 0) {
      affinity.podAffinity = {};

      if (podAffinityRequired.length > 0) {
        affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution =
          podAffinityRequired.map(rule => ({
            topologyKey: rule.topologyKey || 'kubernetes.io/hostname',
            labelSelector: {
              matchExpressions: (rule.podLabels || []).map(label => ({
                key: label.key,
                operator: label.operator,
                values: label.values,
              })),
            },
          }));
      }

      if (podAffinityPreferred.length > 0) {
        affinity.podAffinity.preferredDuringSchedulingIgnoredDuringExecution =
          podAffinityPreferred.map(rule => ({
            weight: rule.weight || 1,
            podAffinityTerm: {
              topologyKey: rule.topologyKey || 'kubernetes.io/hostname',
              labelSelector: {
                matchExpressions: (rule.podLabels || []).map(label => ({
                  key: label.key,
                  operator: label.operator,
                  values: label.values,
                })),
              },
            },
          }));
      }
    }

    // Build podAntiAffinity
    if (podAntiAffinityRequired.length > 0 || podAntiAffinityPreferred.length > 0) {
      affinity.podAntiAffinity = {};

      if (podAntiAffinityRequired.length > 0) {
        affinity.podAntiAffinity.requiredDuringSchedulingIgnoredDuringExecution =
          podAntiAffinityRequired.map(rule => ({
            topologyKey: rule.topologyKey || 'kubernetes.io/hostname',
            labelSelector: {
              matchExpressions: (rule.podLabels || []).map(label => ({
                key: label.key,
                operator: label.operator,
                values: label.values,
              })),
            },
          }));
      }

      if (podAntiAffinityPreferred.length > 0) {
        affinity.podAntiAffinity.preferredDuringSchedulingIgnoredDuringExecution =
          podAntiAffinityPreferred.map(rule => ({
            weight: rule.weight || 1,
            podAffinityTerm: {
              topologyKey: rule.topologyKey || 'kubernetes.io/hostname',
              labelSelector: {
                matchExpressions: (rule.podLabels || []).map(label => ({
                  key: label.key,
                  operator: label.operator,
                  values: label.values,
                })),
              },
            },
          }));
      }
    }

    updateTemplateSpec({ affinity });
  };

  const handleEvictionStrategyChange = (enabled: boolean) => {
    updateTemplateSpec({ evictionStrategy: enabled ? 'LiveMigrate' : undefined });
  };

  // Advanced Details handlers
  const handleFirmwareChange = (type: FirmwareType) => {
    // Keep uuid and serial: the guest sees them as its machine identity
    const domain = resource.spec?.template?.spec?.domain;
    updateDomain({
      firmware: withFirmwareType(domain?.firmware, type),
      // KubeVirt requires SMM for Secure Boot
      ...(type === 'uefi-secure' && {
        features: { ...(domain?.features || {}), smm: { enabled: true } },
      }),
    });
  };

  const handleCpuModelChange = (model: string) => {
    const currentCpu = resource.spec?.template?.spec?.domain?.cpu || {};
    updateDomain({
      cpu: {
        ...currentCpu,
        model: model || undefined,
      },
    });
  };

  const handleArchitectureChange = (nextArchitecture: VMArchitecture) => {
    const currentDomain = resource.spec?.template?.spec?.domain || {};
    const currentCpu = currentDomain.cpu || {};
    const currentCpuModel = currentCpu.model || '';
    const currentMachineType = currentDomain.machine?.type || '';
    const remainingCpuFeatures =
      nextArchitecture === 'amd64'
        ? currentCpu.features
        : currentCpu.features?.filter(
            (feature: KubeResourceBuilder) => feature.name !== 'vmx' && feature.name !== 'svm'
          );

    updateTemplateSpec({
      architecture: nextArchitecture,
      domain: {
        ...currentDomain,
        cpu: {
          ...currentCpu,
          model: isCPUModelCompatible(
            currentCpuModel,
            nextArchitecture,
            cpuModelsByArchitecture[nextArchitecture]
          )
            ? currentCpu.model
            : undefined,
          features: remainingCpuFeatures?.length ? remainingCpuFeatures : undefined,
        },
        machine: isMachineTypeCompatible(currentMachineType, nextArchitecture)
          ? currentDomain.machine
          : undefined,
      },
    });
  };

  const handleNestedVirtualizationChange = (enabled: boolean) => {
    updateDomain({
      cpu: withNestedVirtualization(resource.spec?.template?.spec?.domain?.cpu, enabled),
    });
  };

  const handleMachineTypeChange = (type: string) => {
    updateDomain({
      machine: type ? { type } : undefined,
    });
  };

  const handleAcpiChange = (enabled: boolean) => {
    updateDomain({
      features: {
        ...resource.spec?.template?.spec?.domain?.features,
        acpi: enabled ? { enabled: true } : undefined,
      },
    });
  };

  const handleTPMChange = (enabled: boolean) => {
    updateDomain({
      devices: {
        ...resource.spec?.template?.spec?.domain?.devices,
        tpm: enabled ? { persistent: true } : undefined,
      },
    });
  };

  const handleEfiPersistentChange = (enabled: boolean) => {
    updateDomain({
      firmware: withEfiPersistent(resource.spec?.template?.spec?.domain?.firmware, enabled),
    });
  };

  const handleHugepagesChange = (pageSize: string) => {
    updateDomain({
      memory: {
        ...resource.spec?.template?.spec?.domain?.memory,
        hugepages: pageSize ? { pageSize } : undefined,
      },
    });
  };

  // Performance handlers
  const handleBlockMultiQueueChange = (enabled: boolean) => {
    updateDevices({ blockMultiQueue: enabled || undefined });
  };

  const handleNetMultiQueueChange = (enabled: boolean) => {
    updateDevices({ networkInterfaceMultiqueue: enabled || undefined });
  };

  const handleIoThreadsPolicyChange = (policy: string) => {
    updateDomain({ ioThreadsPolicy: policy || undefined });
  };

  // Device handlers
  const handleSoundChange = (enabled: boolean) => {
    updateDevices({ sound: enabled ? { name: 'sound0', model: 'ich9' } : undefined });
  };

  const handleWatchdogChange = (enabled: boolean) => {
    updateDevices({
      watchdog: enabled ? { name: 'watchdog0', i6300esb: { action: 'reset' } } : undefined,
    });
  };

  const handleWatchdogActionChange = (action: string) => {
    updateDevices({
      watchdog: { name: 'watchdog0', i6300esb: { action } },
    });
  };

  const handleRngChange = (enabled: boolean) => {
    updateDevices({ rng: enabled ? {} : undefined });
  };

  const handlePanicDeviceChange = (enabled: boolean) => {
    updateDevices({ panicDevices: enabled ? [{ model: 'isa' }] : undefined });
  };

  const handleDownwardMetricsChange = (enabled: boolean) => {
    updateDevices({ downwardMetrics: enabled ? {} : undefined });
  };

  // Security handler
  const handleSmmChange = (enabled: boolean) => {
    const currentFeatures = resource.spec?.template?.spec?.domain?.features || {};
    updateDomain({
      features: {
        ...currentFeatures,
        smm: enabled ? { enabled: true } : undefined,
      },
    });
  };

  // Auto-attach handlers (write false to disable, remove to re-enable)
  const handleAutoAttachChange = (field: string, enabled: boolean) => {
    updateDevices({ [field]: enabled ? undefined : false });
  };

  // Scheduling handler
  const handlePriorityClassChange = (className: string) => {
    updateTemplateSpec({ priorityClassName: className || undefined });
  };

  const handleTimezoneChange = (tz: string) => {
    updateDomain({
      clock: tz ? { timezone: tz } : undefined,
    });
  };

  const handleUserDataModeChange = (mode: 'none' | 'cloudInit' | 'ignition') => {
    setChosenUserDataMode(mode);
    const volumes = resource.spec?.template?.spec?.volumes || [];
    const current = findUserDataVolume(volumes);
    if (mode === 'none') {
      // Remove the user-data volume and its disk (a Secret it refers to is left alone)
      resetDataTypes(undefined);
      if (!current) return;
      const volumeName = current.volume.name;
      const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];
      onChange({
        ...resource,
        spec: {
          ...resource.spec,
          template: {
            ...resource.spec?.template,
            spec: {
              ...resource.spec?.template?.spec,
              volumes: volumes.filter((_: KubeResourceBuilder, i: number) => i !== current.index),
              domain: {
                ...resource.spec?.template?.spec?.domain,
                devices: {
                  ...resource.spec?.template?.spec?.domain?.devices,
                  disks: disks.filter((d: KubeResourceBuilder) => d.name !== volumeName),
                },
              },
            },
          },
        },
      });
      return;
    }
    // User data in a Secret cannot be converted or inspected: keep it and only change the editor
    // (a ConfigDrive can carry either kind)
    const currentSource = current?.volume[current.key];
    if (currentSource?.secretRef) {
      resetDataTypes(currentSource);
      // Ignition needs a ConfigDrive: move the source (with its Secret) there; otherwise keep it
      if (mode === 'ignition' && current?.key === 'cloudInitNoCloud') {
        updateTemplateSpec({
          volumes: ownUserData(
            volumes.map((v: KubeResourceBuilder, i: number) =>
              i === current.index ? { name: v.name, cloudInitConfigDrive: currentSource } : v
            )
          ),
        });
      }
      return;
    }
    resetDataTypes(undefined); // the new data below is inline
    // Keep the volume's name (its disk refers to it) and position; replace only its source
    const volumeName = current?.volume.name || DEFAULT_USER_DATA_VOLUME;
    const newVolume =
      mode === 'cloudInit'
        ? { name: volumeName, cloudInitNoCloud: { userData: '#cloud-config\n' } }
        : {
            name: volumeName,
            cloudInitConfigDrive: { userData: '{"ignition": {"version": "3.3.0"}}' },
          };
    const newVolumes = ownUserData(
      current
        ? volumes.map((v: KubeResourceBuilder, i: number) => (i === current.index ? newVolume : v))
        : [...volumes, newVolume]
    );

    // Also ensure the user-data volume has a disk
    const disks = resource.spec?.template?.spec?.domain?.devices?.disks || [];
    const hasDisk = disks.some((d: KubeResourceBuilder) => d.name === volumeName);
    const newDisks = hasDisk ? disks : [...disks, { name: volumeName, disk: { bus: 'virtio' } }];

    onChange({
      ...resource,
      spec: {
        ...resource.spec,
        template: {
          ...resource.spec?.template,
          spec: {
            ...resource.spec?.template?.spec,
            volumes: newVolumes,
            domain: {
              ...resource.spec?.template?.spec?.domain,
              devices: {
                ...resource.spec?.template?.spec?.domain?.devices,
                disks: newDisks,
              },
            },
          },
        },
      },
    });
  };

  // The handlers below edit the VM's own user-data volume (name, position and other fields kept)
  const handleCloudInitUserDataChange = (type: 'inline' | 'base64' | 'secret', data: string) => {
    updateTemplateSpec(
      withUserDataVolumes(
        withUserData(resource.spec?.template?.spec?.volumes, source =>
          setDataField(source, 'userData', type, data)
        )
      )
    );
  };

  const handleCloudInitNetworkDataChange = (type: 'inline' | 'base64' | 'secret', data: string) => {
    updateTemplateSpec(
      withUserDataVolumes(
        withUserData(resource.spec?.template?.spec?.volumes, source =>
          setDataField(source, 'networkData', type, data)
        )
      )
    );
  };

  const handleIgnitionDataChange = (type: 'inline' | 'base64' | 'secret', data: string) => {
    updateTemplateSpec(
      withUserDataVolumes(
        withUserData(
          resource.spec?.template?.spec?.volumes,
          source => setDataField(source, 'userData', type, data),
          'cloudInitConfigDrive'
        )
      )
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {/* Name and Metadata Section */}
      <Accordion defaultExpanded sx={{ borderLeft: '3px solid #795548' }}>
        <AccordionSummary
          expandIcon={<Icon icon="mdi:chevron-down" />}
          sx={{ bgcolor: 'rgba(121, 85, 72, 0.06)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon icon="mdi:tag-outline" color="#795548" />
            <Typography variant="h6">Name and Metadata</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          <MandatoryTextField
            fullWidth
            label="Name"
            value={name}
            onChange={e => handleNameChange(e.target.value)}
            showErrors={showErrors}
            helperText={editMode ? 'Name cannot be changed' : 'Unique name for the virtual machine'}
            disabled={editMode}
            sx={{ mb: 2 }}
          />

          <Autocomplete
            fullWidth
            options={namespaces}
            value={namespace}
            onChange={(_, newValue) => handleNamespaceChange(newValue || 'default')}
            disabled={editMode || !!namespaceLockedReason}
            renderInput={params => (
              <TextField
                {...params}
                label="Namespace"
                required
                helperText={
                  showErrors && !namespace
                    ? 'Namespace is required'
                    : namespaceLockedReason
                    ? namespaceLockedReason
                    : editMode
                    ? 'Namespace cannot be changed'
                    : 'Namespace for the VM'
                }
                sx={showErrors && !namespace ? mandatoryFieldSx : undefined}
              />
            )}
            sx={{ mb: 2 }}
          />

          <Divider sx={{ my: 2 }} />

          {/* Labels */}
          <Typography variant="subtitle1" sx={{ mb: 1 }}>
            Labels
          </Typography>
          <Box sx={{ mb: 2 }}>
            {labels.map((label, index) => (
              <Box key={index} sx={{ display: 'flex', gap: 1, mb: 1 }}>
                <TextField
                  label="Key"
                  value={label.key}
                  onChange={e => {
                    const newLabels = [...labels];
                    newLabels[index] = { ...label, key: e.target.value };
                    handleLabelsChange(newLabels);
                  }}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Value"
                  value={label.value}
                  onChange={e => {
                    const newLabels = [...labels];
                    newLabels[index] = { ...label, value: e.target.value };
                    handleLabelsChange(newLabels);
                  }}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <IconButton
                  onClick={() => {
                    const newLabels = labels.filter((_, i) => i !== index);
                    handleLabelsChange(newLabels);
                  }}
                  size="small"
                >
                  <Icon icon="mdi:delete" />
                </IconButton>
              </Box>
            ))}
            <Button
              startIcon={<Icon icon="mdi:plus" />}
              onClick={() => handleLabelsChange([...labels, { key: '', value: '' }])}
              size="small"
            >
              Add Label
            </Button>
          </Box>

          {/* Annotations */}
          <Typography variant="subtitle1" sx={{ mb: 1 }}>
            Annotations
          </Typography>
          <Box>
            {annotations.map((annotation, index) => (
              <Box key={index} sx={{ display: 'flex', gap: 1, mb: 1 }}>
                <TextField
                  label="Key"
                  value={annotation.key}
                  onChange={e => {
                    const newAnnotations = [...annotations];
                    newAnnotations[index] = { ...annotation, key: e.target.value };
                    handleAnnotationsChange(newAnnotations);
                  }}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="Value"
                  value={annotation.value}
                  onChange={e => {
                    const newAnnotations = [...annotations];
                    newAnnotations[index] = { ...annotation, value: e.target.value };
                    handleAnnotationsChange(newAnnotations);
                  }}
                  size="small"
                  sx={{ flex: 1 }}
                />
                <IconButton
                  onClick={() => {
                    const newAnnotations = annotations.filter((_, i) => i !== index);
                    handleAnnotationsChange(newAnnotations);
                  }}
                  size="small"
                >
                  <Icon icon="mdi:delete" />
                </IconButton>
              </Box>
            ))}
            <Button
              startIcon={<Icon icon="mdi:plus" />}
              onClick={() => handleAnnotationsChange([...annotations, { key: '', value: '' }])}
              size="small"
            >
              Add Annotation
            </Button>
          </Box>
        </AccordionDetails>
      </Accordion>

      {/* Boot Source Section — hidden in edit mode (boot disks should not be changed) */}
      {!editMode && (
        <Accordion defaultExpanded sx={{ borderLeft: '3px solid #ff9800' }}>
          <AccordionSummary
            expandIcon={<Icon icon="mdi:chevron-down" />}
            sx={{ bgcolor: 'rgba(255, 152, 0, 0.06)' }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Icon icon="mdi:disc" color="#ff9800" />
              <Typography variant="h6">Boot Source</Typography>
            </Box>
          </AccordionSummary>
          <AccordionDetails>
            <Box sx={{ mb: 2 }}>
              <CatalogButton onClick={() => setBootCatalogOpen(true)} />
            </Box>

            {/* Boot Source Type selector */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Select
                value={bootSourceType}
                onChange={e => {
                  const newType = e.target.value as string;
                  setBootSourceTypeOverride(newType);
                  if (!newType) {
                    clearBootSource();
                    return;
                  }
                  // Create initial DVT based on type
                  switch (newType) {
                    case 'dataSource':
                      // Don't create DVT yet, wait for DataSource selection
                      clearBootSource();
                      break;
                    case 'registry':
                      handleBootDvtUpdate(buildRegistryDataVolumeSource('', vmArchitecture));
                      break;
                    case 'http':
                      handleBootDvtUpdate({ source: { http: { url: '' } } });
                      break;
                    case 'pvc':
                      handleBootDvtUpdate({
                        source: { pvc: { name: '', namespace: namespace } },
                      });
                      break;
                    case 'upload': {
                      // Must set both DVT and runStrategy in one onChange call,
                      // otherwise the second updateSpec overwrites the first.
                      const dvts = resource.spec?.dataVolumeTemplates || [];
                      const bootIdx = dvts.findIndex(
                        (d: KubeResourceBuilder) =>
                          d.spec?.sourceRef || d.metadata?.name?.endsWith('-boot-volume')
                      );
                      const uploadDvt = {
                        metadata: { name: `${name}-boot-volume` },
                        spec: {
                          source: { upload: {} },
                          storage: {
                            ...(bootIdx >= 0 ? dvts[bootIdx].spec?.storage : {}),
                            resources: {
                              requests: {
                                storage:
                                  (bootIdx >= 0 &&
                                    dvts[bootIdx].spec?.storage?.resources?.requests?.storage) ||
                                  '30Gi',
                              },
                            },
                          },
                        },
                      };
                      const newDvts =
                        bootIdx >= 0
                          ? dvts.map((d: KubeResourceBuilder, i: number) =>
                              i === bootIdx ? uploadDvt : d
                            )
                          : [...dvts, uploadDvt];
                      updateSpec({
                        dataVolumeTemplates: newDvts,
                        runStrategy: 'Halted',
                      });
                      break;
                    }
                    case 'blank':
                      handleBootDvtUpdate({ source: { blank: {} } });
                      break;
                  }
                }}
                displayEmpty
              >
                <MenuItem value="">
                  <em>No boot source</em>
                </MenuItem>
                <MenuItem value="dataSource">DataSource (Bootable Volume)</MenuItem>
                <MenuItem value="registry">Container Registry</MenuItem>
                <MenuItem value="http">HTTP/HTTPS URL</MenuItem>
                <MenuItem value="s3">S3 Object Storage</MenuItem>
                <MenuItem value="pvc">PVC Clone</MenuItem>
                <MenuItem value="upload">Upload (virtctl)</MenuItem>
                <MenuItem value="blank">Blank Disk</MenuItem>
              </Select>
            </FormControl>

            {/* DataSource specific fields */}
            {bootSourceType === 'dataSource' && (
              <>
                <FormControl fullWidth>
                  <Select
                    value={bootSourceId}
                    onChange={e => handleBootSourceChange(e.target.value)}
                    displayEmpty
                  >
                    <MenuItem value="" disabled>
                      Select a data source
                    </MenuItem>
                    {dataSources?.map(ds => (
                      <MenuItem key={ds.metadata.uid} value={ds.getName()}>
                        {ds.getName()} - {ds.getOperatingSystem()} ({ds.getSize()})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                {selectedBootSource && (
                  <Box sx={{ mt: 2, p: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
                    <Typography variant="body2">
                      <strong>OS:</strong> {selectedBootSource.getOperatingSystem()}
                    </Typography>
                    <Typography variant="body2">
                      <strong>Size:</strong> {selectedBootSource.getSize()}
                    </Typography>
                  </Box>
                )}
              </>
            )}

            {/* Registry specific fields */}
            {bootSourceType === 'registry' && (
              <TextField
                fullWidth
                label="Registry URL"
                value={bootDvt?.spec?.source?.registry?.url || ''}
                onChange={e =>
                  handleBootDvtUpdate(buildRegistryDataVolumeSource(e.target.value, vmArchitecture))
                }
                placeholder="docker://quay.io/fedora/fedora-coreos-kubevirt:stable"
                helperText="Container registry URL (must start with docker:// or oci-archive://)"
              />
            )}

            {/* HTTP specific fields */}
            {bootSourceType === 'http' && (
              <TextField
                fullWidth
                label="Image URL"
                value={bootDvt?.spec?.source?.http?.url || ''}
                onChange={e => handleBootDvtUpdate({ source: { http: { url: e.target.value } } })}
                placeholder="https://example.com/disk-image.qcow2"
                helperText="URL to ISO, qcow2, or raw disk image"
              />
            )}

            {/* S3 specific fields */}
            {bootSourceType === 's3' && (
              <>
                <TextField
                  fullWidth
                  label="S3 URL"
                  value={bootDvt?.spec?.source?.s3?.url || ''}
                  onChange={e =>
                    handleBootDvtUpdate({
                      source: {
                        s3: {
                          url: e.target.value.trim(),
                          ...(bootDvt?.spec?.source?.s3?.secretRef
                            ? { secretRef: bootDvt.spec.source.s3.secretRef }
                            : {}),
                        },
                      },
                    })
                  }
                  error={
                    !!(
                      bootDvt?.spec?.source?.s3?.url &&
                      !bootDvt.spec.source.s3.url.startsWith('https://') &&
                      !bootDvt.spec.source.s3.url.startsWith('http://')
                    )
                  }
                  placeholder="https://s3.eu-west-1.amazonaws.com/bucket/disk-image.qcow2"
                  helperText={
                    bootDvt?.spec?.source?.s3?.url &&
                    !bootDvt.spec.source.s3.url.startsWith('https://') &&
                    !bootDvt.spec.source.s3.url.startsWith('http://')
                      ? 'URL must start with https:// or http:// (not s3://)'
                      : 'Format: https://s3.<region>.amazonaws.com/<bucket>/<object> or https://<minio-host>/<bucket>/<object>'
                  }
                />
                <Tooltip
                  title={
                    <span>
                      Secret must contain keys:
                      <br />
                      <code>accessKeyId</code> and <code>secretKey</code>
                    </span>
                  }
                  arrow
                  placement="top-start"
                >
                  <Autocomplete
                    fullWidth
                    options={secrets}
                    value={bootDvt?.spec?.source?.s3?.secretRef || ''}
                    onChange={(_, newValue) =>
                      handleBootDvtUpdate({
                        source: {
                          s3: {
                            url: bootDvt?.spec?.source?.s3?.url || '',
                            ...(newValue ? { secretRef: newValue } : {}),
                          },
                        },
                      })
                    }
                    renderInput={params => (
                      <TextField
                        {...params}
                        label="S3 Credentials Secret"
                        placeholder="Select secret..."
                        helperText="Secret with accessKeyId and secretKey (required)"
                      />
                    )}
                  />
                </Tooltip>
              </>
            )}

            {/* PVC Clone specific fields */}
            {bootSourceType === 'pvc' && (
              <Grid container spacing={2}>
                <Grid item xs={6}>
                  <Autocomplete
                    fullWidth
                    options={namespaces}
                    value={bootDvt?.spec?.source?.pvc?.namespace || namespace}
                    onChange={(_, newValue) => {
                      handleBootDvtUpdate({
                        source: {
                          pvc: {
                            name: bootDvt?.spec?.source?.pvc?.name || '',
                            namespace: newValue || namespace,
                          },
                        },
                      });
                    }}
                    renderInput={params => <TextField {...params} label="Source Namespace" />}
                  />
                </Grid>
                <Grid item xs={6}>
                  <Autocomplete
                    fullWidth
                    options={pvcs}
                    value={bootDvt?.spec?.source?.pvc?.name || ''}
                    onChange={(_, newValue) => {
                      handleBootDvtUpdate({
                        source: {
                          pvc: {
                            name: newValue || '',
                            namespace: bootDvt?.spec?.source?.pvc?.namespace || namespace,
                          },
                        },
                      });
                    }}
                    renderInput={params => <TextField {...params} label="Source PVC" />}
                  />
                </Grid>
              </Grid>
            )}

            {/* Upload info */}
            {bootSourceType === 'upload' && (
              <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                <Alert severity="warning" sx={{ '& .MuiAlert-message': { color: '#ffb74d' } }}>
                  The VM will be created with <strong>runStrategy: Halted</strong> so the upload can
                  complete before the VM starts.
                </Alert>
                <Alert severity="info">
                  <Typography variant="body2" gutterBottom>
                    <strong>After creating the VM, upload a disk image:</strong>
                  </Typography>
                  <CopyCodeBlock
                    title="Step 1 — Port-forward the CDI upload proxy"
                    code={`kubectl port-forward -n cdi svc/cdi-uploadproxy 3443:443 &\nPF_PID=$!`}
                  />
                  <CopyCodeBlock
                    title="Step 2 — Upload a local disk image"
                    code={`virtctl image-upload dv ${
                      name || '<vm-name>'
                    }-boot-volume \\\n  --namespace ${namespace} \\\n  --size=${
                      resource.spec?.dataVolumeTemplates?.find((d: KubeResourceBuilder) =>
                        d.metadata?.name?.endsWith('-boot-volume')
                      )?.spec?.storage?.resources?.requests?.storage || '30Gi'
                    } \\\n  --uploadproxy-url=https://localhost:3443 \\\n  --insecure \\\n  --image-path=/path/to/disk.qcow2`}
                  />
                  <CopyCodeBlock
                    title="Step 3 — Start the VM and stop the port-forward"
                    code={`virtctl start ${name || '<vm-name>'} -n ${namespace}\nkill $PF_PID`}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1 }}>
                    Supported formats: qcow2, raw, ISO, vmdk (auto-detected). The{' '}
                    <code>--insecure</code> flag is needed because the port-forward uses a
                    self-signed certificate.
                  </Typography>
                </Alert>
              </Box>
            )}

            {/* Blank info */}
            {bootSourceType === 'blank' && (
              <Alert severity="info" sx={{ mt: 1 }}>
                A blank disk will be created. You can install an OS via PXE boot or attach an ISO.
              </Alert>
            )}

            {/* Common fields: Size + Storage Class — shown for all boot source types */}
            {bootSourceType && (
              <>
                <Autocomplete
                  fullWidth
                  sx={{ mt: 2 }}
                  options={storageClasses}
                  value={bootDvt?.spec?.storage?.storageClassName || null}
                  onChange={(_, newValue) => {
                    const dvts = resource.spec?.dataVolumeTemplates || [];
                    const idx = dvts.findIndex(
                      (d: KubeResourceBuilder) =>
                        d.spec?.sourceRef || d.metadata?.name?.endsWith('-boot-volume')
                    );
                    if (idx === -1) return;
                    const dvt = { ...dvts[idx] };
                    const storage = { ...dvt.spec?.storage };
                    if (newValue) {
                      storage.storageClassName = newValue;
                    } else {
                      delete storage.storageClassName;
                    }
                    dvt.spec = { ...dvt.spec, storage };
                    const newDvts = [...dvts];
                    newDvts[idx] = dvt;
                    updateSpec({ dataVolumeTemplates: newDvts });
                  }}
                  renderInput={params => (
                    <TextField
                      {...params}
                      label="Target Storage Class (optional)"
                      helperText="Storage class for the boot disk. Leave empty to use the cluster default."
                    />
                  )}
                />
                {(() => {
                  const currentSize = bootDvt?.spec?.storage?.resources?.requests?.storage || '';
                  const minSize =
                    bootSourceType === 'dataSource' ? selectedBootSource?.getSize() : '';
                  const isBelowMin =
                    !!minSize &&
                    !!currentSize &&
                    parseSizeToBytes(currentSize) < parseSizeToBytes(minSize);
                  return (
                    <>
                      <TextField
                        fullWidth
                        sx={{ mt: 2, ...(isBelowMin ? mandatoryFieldSx : {}) }}
                        label="Boot Disk Size"
                        value={currentSize}
                        onChange={e => {
                          const dvts = resource.spec?.dataVolumeTemplates || [];
                          const idx = dvts.findIndex(
                            (d: KubeResourceBuilder) =>
                              d.spec?.sourceRef || d.metadata?.name?.endsWith('-boot-volume')
                          );
                          if (idx === -1) return;
                          const dvt = { ...dvts[idx] };
                          dvt.spec = {
                            ...dvt.spec,
                            storage: {
                              ...dvt.spec?.storage,
                              resources: {
                                ...dvt.spec?.storage?.resources,
                                requests: {
                                  ...dvt.spec?.storage?.resources?.requests,
                                  storage: e.target.value,
                                },
                              },
                            },
                          };
                          const newDvts = [...dvts];
                          newDvts[idx] = dvt;
                          updateSpec({ dataVolumeTemplates: newDvts });
                        }}
                        helperText="Size of the boot disk (e.g. 30Gi, 50Gi)"
                      />
                      {isBelowMin && (
                        <Alert
                          severity="warning"
                          sx={{ mt: 1, '& .MuiAlert-message': { color: '#ffb74d' } }}
                        >
                          Disk size <strong>{currentSize}</strong> is below the DataSource minimum
                          of <strong>{minSize}</strong>. CDI will fail to provision with a smaller
                          disk.
                        </Alert>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </AccordionDetails>
        </Accordion>
      )}

      {/* Resources Section (open when the memory settings cannot be saved, to show why) */}
      <Accordion defaultExpanded={!!memoryError} sx={{ borderLeft: '3px solid #9c27b0' }}>
        <AccordionSummary
          expandIcon={<Icon icon="mdi:chevron-down" />}
          sx={{ bgcolor: 'rgba(156, 39, 176, 0.06)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon icon="mdi:memory" color="#9c27b0" />
            <Typography variant="h6">Resources</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          <Autocomplete
            fullWidth
            size="small"
            options={(clusterPreferences || [])
              .map(p => p.getName())
              .sort((a, b) => a.localeCompare(b))}
            value={resource.spec?.preference?.name || null}
            onChange={(_e, name) => {
              const newSpec = { ...resource.spec };
              if (name) newSpec.preference = { kind: 'VirtualMachineClusterPreference', name };
              else delete newSpec.preference;
              // KubeVirt checks the preference's vCPU requirement only in its preferred
              // topology (windows.2k25: sockets), so lay the vCPUs out that way
              const pref = name ? clusterPreferences?.find(p => p.getName() === name) : undefined;
              const domain = newSpec.template?.spec?.domain;
              if (pref && domain?.cpu && !newSpec.instancetype) {
                const vcpus =
                  (domain.cpu.cores || 1) * (domain.cpu.sockets || 1) * (domain.cpu.threads || 1);
                newSpec.template = {
                  ...newSpec.template,
                  spec: {
                    ...newSpec.template.spec,
                    domain: {
                      ...domain,
                      cpu: withPreferenceVcpus(domain.cpu, vcpus, pref.spec?.cpu),
                    },
                  },
                };
              }
              onChange({ ...resource, spec: newSpec });
            }}
            renderInput={params => (
              <TextField
                {...params}
                label="Guest OS preference (optional)"
                placeholder="e.g. windows.2k25.virtio"
                helperText={
                  resource.spec?.preference?.kind === 'VirtualMachinePreference'
                    ? 'Namespaced preference'
                    : 'Defaults for the guest OS: Windows gets Hyper-V enlightenments, clock and timers, tablet input, TPM, EFI. Settings made in this form take precedence.'
                }
              />
            )}
            sx={{ mb: 2 }}
          />
          <FormControl component="fieldset" sx={{ mb: 2 }}>
            <RadioGroup
              row
              value={resourceMode}
              onChange={e => handleResourceModeChange(e.target.value as 'instanceType' | 'custom')}
            >
              <FormControlLabel
                value="instanceType"
                control={<Radio />}
                label={
                  <>
                    Instance Type <InfoTooltip text={TOOLTIPS.instanceType} />
                  </>
                }
              />
              <FormControlLabel value="custom" control={<Radio />} label="Custom" />
            </RadioGroup>
          </FormControl>

          {resourceMode === 'instanceType' ? (
            <>
              <Autocomplete
                fullWidth
                options={clusterInstanceTypes}
                value={selectedInstanceType}
                onChange={(_, newValue) => handleInstanceTypeChange(newValue)}
                getOptionLabel={option => option.getName()}
                renderOption={(props, option) => (
                  <li {...props} key={option.metadata.uid}>
                    <Box sx={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                      <Typography variant="body1">
                        <strong>{option.getName()}</strong>
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {option.getCPU()} CPU, {option.getMemory()} Memory
                      </Typography>
                    </Box>
                  </li>
                )}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Select an instance type"
                    required
                    placeholder="Search instance types..."
                  />
                )}
                ListboxProps={{
                  style: { maxHeight: 300 },
                }}
              />

              {selectedInstanceType && (
                <Box sx={{ mt: 2, p: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
                  <Typography variant="body2">
                    <strong>CPU:</strong> {selectedInstanceType.getCPU()} cores
                  </Typography>
                  <Typography variant="body2">
                    <strong>Memory:</strong> {selectedInstanceType.getMemory()}
                  </Typography>
                  <Typography variant="body2">
                    <strong>Vendor:</strong> {selectedInstanceType.getVendor()}
                  </Typography>
                </Box>
              )}
            </>
          ) : (
            <Grid container spacing={2}>
              <Grid item xs={6}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  vCPU
                </Typography>
                {!useAdvancedTopologyState ? (
                  <TextField
                    fullWidth
                    label="vCPU"
                    value={customCpu}
                    onChange={e => handleCustomCpuChange(e.target.value)}
                    inputProps={{ min: 1, type: 'number' }}
                  />
                ) : (
                  <>
                    <TextField
                      fullWidth
                      label="Core(s)"
                      value={cpuCores}
                      onChange={e =>
                        handleAdvancedTopologyChange(e.target.value, cpuSockets, cpuThreads)
                      }
                      inputProps={{ min: 1, type: 'number' }}
                      sx={{ mb: 1 }}
                    />
                    <TextField
                      fullWidth
                      label="Socket(s)"
                      value={cpuSockets}
                      onChange={e =>
                        handleAdvancedTopologyChange(cpuCores, e.target.value, cpuThreads)
                      }
                      inputProps={{ min: 1, type: 'number' }}
                      sx={{ mb: 1 }}
                    />
                    <TextField
                      fullWidth
                      label="Thread(s)"
                      value={cpuThreads}
                      onChange={e =>
                        handleAdvancedTopologyChange(cpuCores, cpuSockets, e.target.value)
                      }
                      inputProps={{ min: 1, type: 'number' }}
                    />
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                      Total vCPUs: {totalVCPUs}
                    </Typography>
                  </>
                )}
                <Button
                  size="small"
                  onClick={() => setUseAdvancedTopologyState(!useAdvancedTopologyState)}
                  sx={{ mt: 1 }}
                >
                  {useAdvancedTopologyState ? '« Simple mode' : '» Use advanced topology'}
                </Button>
              </Grid>
              <Grid item xs={6}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  Memory
                </Typography>
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <TextField
                    fullWidth
                    label="Memory"
                    value={memoryDraft ?? customMemory}
                    onChange={e => {
                      setMemoryDraft(e.target.value);
                      handleCustomMemoryChange(e.target.value, shownMemoryUnit);
                    }}
                    onFocus={() => setMemoryUnitDraft(u => u ?? customMemoryUnit)}
                    // Leaving the box: show the value that will be saved, in its own unit
                    onBlur={() => {
                      setMemoryDraft(null);
                      setMemoryUnitDraft(null);
                    }}
                    inputProps={{ min: 1, type: 'number' }}
                    error={!!memoryError}
                    helperText={
                      memoryError ||
                      (memoryDraft === ''
                        ? `Enter the memory (${guestMemory || 'not set'} is kept until you do)`
                        : undefined) ||
                      (guestMemory && !customMemoryForm
                        ? `Current: ${guestMemory} (shown as entered in the VM spec)`
                        : 'Guest memory (spec.domain.memory.guest)')
                    }
                  />
                  <Select
                    value={shownMemoryUnit}
                    onChange={e => handleMemoryUnitChange(e.target.value as MemoryUnit)}
                    sx={{ minWidth: 80 }}
                  >
                    <MenuItem value="Mi">MiB</MenuItem>
                    <MenuItem value="Gi">GiB</MenuItem>
                  </Select>
                </Box>
                {/* Hugepages */}
                <FormControl fullWidth sx={{ mt: 2 }}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Hugepages (optional) — required for OVS-DPDK / vhost-user interfaces
                  </Typography>
                  <Select
                    size="small"
                    value={hugepages}
                    onChange={e => handleHugepagesChange(e.target.value)}
                    displayEmpty
                  >
                    <MenuItem value="">None (default 4Ki pages)</MenuItem>
                    <MenuItem value="2Mi">
                      2Mi — standard hugepages, good for most workloads
                    </MenuItem>
                    <MenuItem value="1Gi">
                      1Gi — large hugepages, best for memory-intensive VMs
                    </MenuItem>
                  </Select>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mt: 0.5, display: 'block' }}
                  >
                    Pre-allocates large memory pages for the VM — reduces TLB misses and improves
                    performance. Requires hugepages to be configured on the host nodes.
                  </Typography>
                  {memoryHugepagesError && (
                    <Typography variant="caption" color="error" sx={{ mt: 0.5, display: 'block' }}>
                      {memoryHugepagesError}
                    </Typography>
                  )}
                </FormControl>
              </Grid>
            </Grid>
          )}
        </AccordionDetails>
      </Accordion>

      {/* Network Interfaces Section */}
      <Accordion sx={{ borderLeft: '3px solid #2196f3' }}>
        <AccordionSummary
          expandIcon={<Icon icon="mdi:chevron-down" />}
          sx={{ bgcolor: 'rgba(33, 150, 243, 0.06)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon icon="mdi:lan" color="#2196f3" />
            <Typography variant="h6">Network Interfaces</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          {resourceMode === 'custom' &&
            !hugepages &&
            currentNetworkInterfaces.some(iface => iface.binding === 'plugin') && (
              <Alert severity="info" sx={{ mb: 2 }}>
                Binding plugins that use vhost-user (such as OVS-DPDK) need hugepages-backed memory.
                Set Hugepages under Resources, or the VM will not start.
              </Alert>
            )}
          {currentNetworkInterfaces.map((iface, index) => (
            <Card key={index} sx={{ mb: 2, p: 2 }}>
              <Grid container spacing={2}>
                <Grid item xs={3}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Interface Name
                  </Typography>
                  <TextField
                    fullWidth
                    value={iface.name}
                    onChange={e => updateNetworkInterface(index, { name: e.target.value })}
                    size="small"
                    error={!iface.name || duplicateNames.has(iface.name)}
                    helperText={
                      !iface.name
                        ? 'Name is required'
                        : duplicateNames.has(iface.name)
                        ? 'Name already used'
                        : undefined
                    }
                  />
                </Grid>
                <Grid item xs={3}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Network Type
                  </Typography>
                  <FormControl fullWidth size="small">
                    <Select
                      value={iface.type}
                      onChange={e => {
                        const newType = e.target.value as 'pod' | 'nad';
                        updateNetworkInterface(index, {
                          type: newType,
                          nadName: undefined,
                          binding: newType === 'pod' ? 'masquerade' : 'bridge',
                          bindingLabel: newType === 'pod' ? 'masquerade' : 'bridge',
                          model: newType === 'nad' ? 'virtio' : undefined,
                        });
                      }}
                    >
                      <MenuItem value="pod" disabled={hasPodNetworking && iface.type !== 'pod'}>
                        Pod Networking
                      </MenuItem>
                      <MenuItem value="nad">Network Attachment</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid item xs={2}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Binding
                  </Typography>
                  <FormControl fullWidth size="small">
                    <Select
                      value={bindingSelectValue(iface) || 'masquerade'}
                      onChange={e =>
                        updateNetworkInterface(
                          index,
                          bindingFromSelectValue(String(e.target.value), iface)
                        )
                      }
                    >
                      {iface.binding === 'other' && (
                        <MenuItem key="other" value="other">
                          {iface.bindingLabel}
                        </MenuItem>
                      )}
                      {iface.type === 'pod'
                        ? [
                            <MenuItem key="masquerade" value="masquerade">
                              Masquerade
                            </MenuItem>,
                            passtBindingEnabled && (
                              <MenuItem key="passt" value="passt">
                                Passt
                              </MenuItem>
                            ),
                          ]
                        : [
                            <MenuItem key="bridge" value="bridge">
                              Bridge
                            </MenuItem>,
                          ]}
                      {/* Network binding plugins registered in the KubeVirt CR (e.g. OVS-DPDK) */}
                      {bindingPluginOptions(registeredBindingPlugins, iface).map(name => (
                        <MenuItem key={`plugin-${name}`} value={`${PLUGIN_PREFIX}${name}`}>
                          {pluginLabel(name)}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                <Grid item xs={2}>
                  {iface.type === 'nad' ? (
                    <>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Select NAD
                      </Typography>
                      <Autocomplete
                        fullWidth
                        size="small"
                        options={nadOptions}
                        groupBy={option => option.namespace}
                        getOptionLabel={option =>
                          option.namespace === namespace ? option.name : option.value
                        }
                        isOptionEqualToValue={(option, value) => option.value === value.value}
                        value={findNadOption(nadOptions, iface.nadName, namespace)}
                        onChange={(_, option) =>
                          updateNetworkInterface(index, { nadName: option?.value || undefined })
                        }
                        renderOption={(props, option) => (
                          <li {...props} key={option.value}>
                            {option.name}
                            {option.unlisted && (
                              <Typography
                                component="span"
                                variant="caption"
                                color="text.secondary"
                                sx={{ ml: 1 }}
                              >
                                (not listed)
                              </Typography>
                            )}
                          </li>
                        )}
                        renderInput={params => (
                          <TextField {...params} placeholder="Search network attachment..." />
                        )}
                      />
                    </>
                  ) : (
                    <>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Network Configuration
                      </Typography>
                      <Typography variant="body2">Default pod networking</Typography>
                    </>
                  )}
                </Grid>
                <Grid item xs={2} sx={{ display: 'flex', alignItems: 'flex-end' }}>
                  <IconButton
                    size="small"
                    onClick={() => removeNetworkInterface(index)}
                    color="error"
                    disabled={currentNetworkInterfaces.length === 1}
                  >
                    <Icon icon="mdi:delete" />
                  </IconButton>
                </Grid>
              </Grid>
            </Card>
          ))}
          <Button
            startIcon={<Icon icon="mdi:plus" />}
            onClick={addNetworkInterface}
            variant="outlined"
            size="small"
          >
            Add Network Interface
          </Button>
        </AccordionDetails>
      </Accordion>

      {/* Additional Disks Section */}
      <Accordion sx={{ borderLeft: '3px solid #ff9800' }}>
        <AccordionSummary
          expandIcon={<Icon icon="mdi:chevron-down" />}
          sx={{ bgcolor: 'rgba(255, 152, 0, 0.06)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon icon="mdi:harddisk" color="#ff9800" />
            <Typography variant="h6">Disks</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          <Table size="small" sx={{ mb: 2 }}>
            <TableHead>
              <TableRow>
                <TableCell>Disk Name</TableCell>
                <TableCell>Source</TableCell>
                <TableCell>Size</TableCell>
                <TableCell>Drive</TableCell>
                <TableCell>Interface</TableCell>
                <TableCell>Storage Class</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {/* User-data disk (read-only), when the VM has one */}
              {userDataVolume && (
                <TableRow>
                  <TableCell>
                    <Typography variant="body2">
                      {userDataVolume?.volume.name || DEFAULT_USER_DATA_VOLUME}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      Other
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      -
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">Disk</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">virtio</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      -
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <IconButton size="small" disabled>
                      <Icon icon="mdi:dots-vertical" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              )}

              {/* Root Disk (bootable) — shown when any boot DVT exists */}
              {bootDvt && !editMode && (
                <TableRow>
                  <TableCell>
                    <Typography variant="body2">rootdisk (bootable)</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {bootSourceType === 'dataSource'
                        ? 'PVC (DataSource)'
                        : bootSourceType === 'registry'
                        ? 'Container Registry'
                        : bootSourceType === 'http'
                        ? 'HTTP/HTTPS URL'
                        : bootSourceType === 's3'
                        ? 'S3 Object Storage'
                        : bootSourceType === 'pvc'
                        ? 'PVC Clone'
                        : bootSourceType === 'upload'
                        ? 'Upload (virtctl)'
                        : bootSourceType === 'blank'
                        ? 'Blank Disk'
                        : '-'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {bootDvt?.spec?.storage?.resources?.requests?.storage ||
                        selectedBootSource?.getSize() ||
                        '30Gi'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">Disk</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">virtio</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {bootDvt?.spec?.storage?.storageClassName || '-'}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <IconButton size="small" disabled>
                      <Icon icon="mdi:dots-vertical" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              )}

              {/* Additional Disks (exclude special volumes) */}
              {/* index = position in currentAdditionalDisks (the special volumes are skipped
                  here, so the row number is not the index) */}
              {currentAdditionalDisks
                .map((disk, index) => ({ disk, index }))
                .filter(
                  ({ disk }) => !['configMap', 'secret', 'serviceAccount'].includes(disk.sourceType)
                )
                .map(({ disk, index }) => (
                  <TableRow key={disk.name}>
                    <TableCell>
                      <Typography variant="body2" component="span">
                        {disk.name}
                      </Typography>
                      {disk.name === osDisk && (
                        <Chip label="OS disk" size="small" color="primary" sx={{ ml: 1 }} />
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{getSourceTypeLabel(disk.sourceType)}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">
                        {(diskPvc(disk) && pvcSizes[diskPvc(disk) as string]) || disk.size || '-'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">
                        {disk.deviceKind === 'lun'
                          ? 'LUN'
                          : disk.deviceKind === 'cdrom'
                          ? 'CD-ROM'
                          : 'Disk'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{disk.bus}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{disk.storageClass || '-'}</Typography>
                    </TableCell>
                    <TableCell align="right">
                      <IconButton size="small" onClick={() => startEditDisk(index)}>
                        <Icon icon="mdi:pencil" />
                      </IconButton>
                      {diskPvc(disk) && (
                        <Tooltip title="Expand disk (grows its PVC)">
                          <IconButton
                            size="small"
                            aria-label="Expand disk"
                            onClick={() =>
                              setExpandPvc({ pvc: diskPvc(disk) as string, disk: disk.name })
                            }
                          >
                            <Icon icon="mdi:resize" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {disk.name === osDisk ? (
                        <Tooltip title="The OS disk cannot be removed here (use the YAML editor)">
                          <span>
                            <IconButton size="small" disabled aria-label="Remove disk">
                              <Icon icon="mdi:delete" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      ) : (
                        <IconButton
                          size="small"
                          onClick={() => removeDisk(index)}
                          disabled={showDiskForm}
                          aria-label="Remove disk"
                        >
                          <Icon icon="mdi:delete" />
                        </IconButton>
                      )}
                    </TableCell>
                  </TableRow>
                ))}

              {/* CD-ROM drives */}
              {cdromDrives.map(drive => (
                <TableRow key={`cdrom-${drive.name}`}>
                  <TableCell>
                    <Typography variant="body2">{drive.name}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography
                      variant="body2"
                      color={drive.media ? 'text.primary' : 'text.secondary'}
                    >
                      {drive.media?.name || drive.otherMedia || 'Empty (no disc)'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      -
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">CD-ROM</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{drive.bus}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      -
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip title={drive.media ? 'Change disc' : 'Insert disc'}>
                      <span>
                        <IconButton
                          size="small"
                          disabled={!!drive.otherMedia}
                          onClick={() => {
                            setCdromError(null);
                            setCdromDialog({ mode: 'insert', drive: drive.name });
                          }}
                        >
                          <Icon icon="mdi:disc-player" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    {cdromHotplug && drive.media && (
                      <Tooltip title="Eject (leave the drive empty)">
                        <IconButton
                          size="small"
                          onClick={() => onChange(ejectCdromMedia(resource, drive.name))}
                        >
                          <Icon icon="mdi:eject" />
                        </IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title="Remove drive">
                      <IconButton
                        size="small"
                        onClick={() => onChange(removeCdromDrive(resource, drive.name))}
                      >
                        <Icon icon="mdi:delete" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {/* Add CD-ROM drive */}
          <Button
            startIcon={<Icon icon="mdi:disc" />}
            onClick={() => {
              setCdromName(nextCdromName(resource.spec?.template?.spec));
              setCdromError(null);
              setCdromDialog({ mode: 'add' });
            }}
            variant="outlined"
            sx={{ mb: 3, mr: 1 }}
            disabled={showDiskForm}
          >
            Add CD-ROM Drive
          </Button>
          <CdromMediaDialog
            open={!!cdromDialog}
            namespace={namespace}
            title={
              cdromDialog?.mode === 'insert'
                ? `Insert disc into ${cdromDialog.drive}`
                : 'Add CD-ROM drive'
            }
            usedClaims={cdromUsedClaims}
            allowEmpty={cdromDialog?.mode === 'add' && cdromHotplug}
            confirmLabel={cdromDialog?.mode === 'add' ? 'Add drive' : 'Insert'}
            error={cdromError}
            onClose={() => setCdromDialog(null)}
            onConfirm={confirmCdrom}
          >
            {cdromDialog?.mode === 'add' && (
              <TextField
                size="small"
                label="Drive name"
                value={cdromName}
                onChange={e => setCdromName(e.target.value)}
                helperText={
                  cdromHotplug
                    ? 'SATA CD-ROM drive. Discs can be inserted and ejected while the VM runs.'
                    : 'SATA CD-ROM drive. Choose a disc: empty drives and live insert/eject need declarative volume hotplug (remove the deprecated HotplugVolumes gate).'
                }
              />
            )}
          </CdromMediaDialog>

          {/* Add Disk Button */}
          <Button
            startIcon={<Icon icon="mdi:plus" />}
            onClick={startAddDisk}
            variant="outlined"
            sx={{ mb: 3 }}
            disabled={showDiskForm}
          >
            Add Disk
          </Button>

          {expandPvc && (
            <ExpandPvcDialog
              open
              namespace={namespace}
              pvcName={expandPvc.pvc}
              diskName={expandPvc.disk}
              isOsDisk={expandPvc.disk === osDisk}
              onClose={() => setExpandPvc(null)}
              onExpanded={size => setPvcSizes(prev => ({ ...prev, [expandPvc.pvc]: size }))}
            />
          )}

          {/* Disk Add/Edit Form */}
          {showDiskForm && (
            <Card sx={{ mb: 3, p: 2, bgcolor: 'action.hover' }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  mb: 2,
                }}
              >
                <Typography variant="h6">
                  {diskEditIndex !== null ? 'Edit Disk' : 'Add Disk'}
                </Typography>
                <Box>
                  <Button
                    size="small"
                    startIcon={<Icon icon="mdi:check" />}
                    onClick={saveDisk}
                    variant="contained"
                    color="primary"
                    sx={{ mr: 1 }}
                  >
                    Save
                  </Button>
                  <Button
                    size="small"
                    startIcon={<Icon icon="mdi:close" />}
                    onClick={cancelDiskForm}
                    variant="outlined"
                  >
                    Cancel
                  </Button>
                </Box>
              </Box>

              <Grid container spacing={2}>
                {lockDiskStorage && (
                  <Grid item xs={12}>
                    <Alert
                      severity="info"
                      action={
                        editedDiskPvc ? (
                          <Button
                            size="small"
                            color="inherit"
                            startIcon={<Icon icon="mdi:resize" />}
                            onClick={() =>
                              setExpandPvc({ pvc: editedDiskPvc, disk: editedDisk?.name || '' })
                            }
                          >
                            Expand…
                          </Button>
                        ) : undefined
                      }
                    >
                      {editedIsOsDisk
                        ? 'This is the OS disk'
                        : editedDisk?.unknownSource && !diskHasExistingDataVolume(editedDisk)
                        ? "The form cannot edit this disk's DataVolume source"
                        : dvListed && pvcListed
                        ? "This disk's DataVolume already exists"
                        : "Could not check whether this disk's DataVolume exists"}
                      , so its source and storage settings cannot be changed here.{' '}
                      {editedDiskPvc
                        ? 'To grow it, use Expand (changes its PVC at once).'
                        : 'To grow it, expand its PVC.'}{' '}
                      {editedIsOsDisk
                        ? 'The interface (bus) can be changed.'
                        : 'To use another source, remove the disk and add a new one.'}
                    </Alert>
                  </Grid>
                )}
                <Grid item xs={6}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Disk Name *
                  </Typography>
                  <TextField
                    fullWidth
                    size="small"
                    value={diskFormData.name}
                    onChange={e => setDiskFormData({ ...diskFormData, name: e.target.value })}
                    required
                  />
                </Grid>
                <Grid item xs={6}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Source Type
                  </Typography>
                  <FormControl fullWidth size="small">
                    <Select
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceType}
                      onChange={e =>
                        setDiskFormData({
                          ...diskFormData,
                          sourceType: e.target.value as AdditionalDisk['sourceType'],
                        })
                      }
                      displayEmpty
                    >
                      <MenuItem value="dataVolume">DataVolume (Import New)</MenuItem>
                      <MenuItem value="dataVolumeExisting">DataVolume (Use Existing)</MenuItem>
                      <MenuItem value="blank">DataVolume (Blank)</MenuItem>
                      <MenuItem value="persistentVolumeClaim">PVC (Use Existing)</MenuItem>
                      <MenuItem value="snapshot">PVC Snapshot (Restore)</MenuItem>
                      <MenuItem value="clone">Clone PVC (Copy)</MenuItem>
                      <MenuItem value="containerDisk">Container Disk</MenuItem>
                      <MenuItem value="empty">Empty Disk</MenuItem>
                      <MenuItem value="ephemeral">Ephemeral</MenuItem>
                      {hostDiskEnabled && <MenuItem value="hostDisk">Host Disk</MenuItem>}
                      {containerPathEnabled && (
                        <MenuItem value="containerPath">Container Path</MenuItem>
                      )}
                    </Select>
                  </FormControl>
                </Grid>

                {diskFormData.sourceType === 'containerDisk' && (
                  <Grid item xs={12}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      Container Image
                    </Typography>
                    <TextField
                      fullWidth
                      size="small"
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceDetail || ''}
                      onChange={e =>
                        setDiskFormData({ ...diskFormData, sourceDetail: e.target.value })
                      }
                      placeholder="registry.example.com/image:tag"
                    />
                  </Grid>
                )}

                {diskFormData.sourceType === 'persistentVolumeClaim' && (
                  <Grid item xs={12}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      PVC Name
                    </Typography>
                    <Autocomplete
                      fullWidth
                      size="small"
                      options={pvcs}
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceDetail || ''}
                      onChange={(_, newValue) =>
                        setDiskFormData({ ...diskFormData, sourceDetail: newValue || undefined })
                      }
                      renderInput={params => <TextField {...params} placeholder="Select PVC..." />}
                    />
                  </Grid>
                )}

                {diskFormData.sourceType === 'snapshot' && (
                  <>
                    <Grid item xs={12}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Snapshot Name
                      </Typography>
                      <Autocomplete
                        fullWidth
                        size="small"
                        options={volumeSnapshots}
                        disabled={lockDiskStorage}
                        value={diskFormData.sourceDetail || ''}
                        onChange={(_, newValue) =>
                          setDiskFormData({ ...diskFormData, sourceDetail: newValue || undefined })
                        }
                        renderInput={params => (
                          <TextField {...params} placeholder="Select snapshot..." />
                        )}
                      />
                    </Grid>
                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Size
                      </Typography>
                      <TextField
                        fullWidth
                        size="small"
                        disabled={lockDiskStorage}
                        value={diskFormData.size?.replace(/[^0-9]/g, '') || '10'}
                        onChange={e => {
                          const unit = diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi';
                          setDiskFormData({ ...diskFormData, size: `${e.target.value}${unit}` });
                        }}
                        type="number"
                      />
                    </Grid>
                    <Grid item xs={2}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Unit
                      </Typography>
                      <FormControl fullWidth size="small">
                        <Select
                          disabled={lockDiskStorage}
                          value={diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi'}
                          onChange={e => {
                            const num = diskFormData.size?.replace(/[^0-9]/g, '') || '10';
                            setDiskFormData({ ...diskFormData, size: `${num}${e.target.value}` });
                          }}
                        >
                          <MenuItem value="Mi">MiB</MenuItem>
                          <MenuItem value="Gi">GiB</MenuItem>
                          <MenuItem value="Ti">TiB</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>
                  </>
                )}

                {diskFormData.sourceType === 'clone' && (
                  <>
                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Source Namespace
                      </Typography>
                      <Autocomplete
                        fullWidth
                        size="small"
                        options={namespaces}
                        disabled={lockDiskStorage}
                        value={diskFormData.sourceNamespace || namespace}
                        onChange={(_, newValue) => {
                          const ns = newValue || namespace;
                          setDiskFormData({
                            ...diskFormData,
                            sourceNamespace: ns,
                            sourceDetail: undefined,
                          });
                          fetchPvcsForNamespace(ns);
                        }}
                        renderInput={params => (
                          <TextField {...params} placeholder="Select namespace..." />
                        )}
                      />
                    </Grid>
                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Source PVC Name
                      </Typography>
                      <Autocomplete
                        fullWidth
                        size="small"
                        options={cloneSourcePvcs[diskFormData.sourceNamespace || namespace] || []}
                        disabled={lockDiskStorage}
                        value={diskFormData.sourceDetail || ''}
                        onChange={(_, newValue) =>
                          setDiskFormData({ ...diskFormData, sourceDetail: newValue || undefined })
                        }
                        renderInput={params => (
                          <TextField {...params} placeholder="Select PVC..." />
                        )}
                      />
                    </Grid>
                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Size
                      </Typography>
                      <TextField
                        fullWidth
                        size="small"
                        disabled={lockDiskStorage}
                        value={diskFormData.size?.replace(/[^0-9]/g, '') || '10'}
                        onChange={e => {
                          const unit = diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi';
                          setDiskFormData({ ...diskFormData, size: `${e.target.value}${unit}` });
                        }}
                        type="number"
                      />
                    </Grid>
                    <Grid item xs={2}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Unit
                      </Typography>
                      <FormControl fullWidth size="small">
                        <Select
                          disabled={lockDiskStorage}
                          value={diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi'}
                          onChange={e => {
                            const num = diskFormData.size?.replace(/[^0-9]/g, '') || '10';
                            setDiskFormData({ ...diskFormData, size: `${num}${e.target.value}` });
                          }}
                        >
                          <MenuItem value="Mi">MiB</MenuItem>
                          <MenuItem value="Gi">GiB</MenuItem>
                          <MenuItem value="Ti">TiB</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>
                  </>
                )}

                {diskFormData.sourceType === 'dataVolumeExisting' && (
                  <Grid item xs={12}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      DataVolume Name
                    </Typography>
                    <Autocomplete
                      fullWidth
                      size="small"
                      options={dataVolumes}
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceDetail || ''}
                      onChange={(_, newValue) =>
                        setDiskFormData({ ...diskFormData, sourceDetail: newValue || undefined })
                      }
                      renderInput={params => (
                        <TextField {...params} placeholder="Select DataVolume..." />
                      )}
                    />
                  </Grid>
                )}

                {diskFormData.sourceType === 'dataVolume' && (
                  <>
                    <Grid item xs={12}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Import Source
                      </Typography>
                      <Select
                        fullWidth
                        size="small"
                        disabled={lockDiskStorage}
                        value={diskFormData.dataVolumeSourceType || 'http'}
                        onChange={e =>
                          setDiskFormData({
                            ...diskFormData,
                            dataVolumeSourceType: e.target.value as
                              | 'http'
                              | 'registry'
                              | 'blank'
                              | 'upload',
                          })
                        }
                      >
                        <MenuItem value="http">HTTP/HTTPS URL</MenuItem>
                        <MenuItem value="registry">Container Registry</MenuItem>
                        <MenuItem value="blank">Blank (Empty)</MenuItem>
                        <MenuItem value="upload">Upload (virtctl)</MenuItem>
                      </Select>
                    </Grid>

                    {diskFormData.dataVolumeSourceType === 'http' && (
                      <Grid item xs={12}>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ mb: 0.5, display: 'block' }}
                        >
                          URL
                        </Typography>
                        <TextField
                          fullWidth
                          size="small"
                          disabled={lockDiskStorage}
                          value={diskFormData.dataVolumeUrl || ''}
                          onChange={e =>
                            setDiskFormData({ ...diskFormData, dataVolumeUrl: e.target.value })
                          }
                          placeholder="https://example.com/disk-image.iso"
                          helperText="URL to ISO, qcow2, or raw disk image"
                        />
                      </Grid>
                    )}

                    {diskFormData.dataVolumeSourceType === 'registry' && (
                      <Grid item xs={12}>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ mb: 0.5, display: 'block' }}
                        >
                          Registry URL
                        </Typography>
                        <TextField
                          fullWidth
                          size="small"
                          disabled={lockDiskStorage}
                          value={diskFormData.dataVolumeUrl || ''}
                          onChange={e =>
                            setDiskFormData({ ...diskFormData, dataVolumeUrl: e.target.value })
                          }
                          placeholder="docker://docker.io/user/image:tag"
                          helperText="Container registry URL (must start with docker:// or oci-archive://)"
                        />
                      </Grid>
                    )}

                    {diskFormData.dataVolumeSourceType === 'upload' && (
                      <Grid item xs={12}>
                        <Alert severity="info">
                          Upload mode: Use virtctl image-upload after creation
                        </Alert>
                      </Grid>
                    )}

                    <Grid item xs={4}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Size
                      </Typography>
                      <TextField
                        fullWidth
                        size="small"
                        disabled={lockDiskStorage}
                        value={diskFormData.size?.replace(/[^0-9]/g, '') || '10'}
                        onChange={e => {
                          const unit = diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi';
                          setDiskFormData({ ...diskFormData, size: `${e.target.value}${unit}` });
                        }}
                        type="number"
                      />
                    </Grid>
                    <Grid item xs={2}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Unit
                      </Typography>
                      <FormControl fullWidth size="small">
                        <Select
                          disabled={lockDiskStorage}
                          value={diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi'}
                          onChange={e => {
                            const num = diskFormData.size?.replace(/[^0-9]/g, '') || '10';
                            setDiskFormData({ ...diskFormData, size: `${num}${e.target.value}` });
                          }}
                        >
                          <MenuItem value="Mi">MiB</MenuItem>
                          <MenuItem value="Gi">GiB</MenuItem>
                          <MenuItem value="Ti">TiB</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>
                  </>
                )}

                {diskFormData.sourceType === 'ephemeral' && (
                  <Grid item xs={12}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      PVC Name (for ephemeral backing)
                    </Typography>
                    <Autocomplete
                      fullWidth
                      size="small"
                      options={pvcs}
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceDetail || ''}
                      onChange={(_, newValue) =>
                        setDiskFormData({ ...diskFormData, sourceDetail: newValue || undefined })
                      }
                      renderInput={params => <TextField {...params} placeholder="Select PVC..." />}
                    />
                  </Grid>
                )}

                {diskFormData.sourceType === 'hostDisk' && (
                  <Grid item xs={12}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      Host Path
                    </Typography>
                    <TextField
                      fullWidth
                      size="small"
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceDetail || ''}
                      onChange={e =>
                        setDiskFormData({ ...diskFormData, sourceDetail: e.target.value })
                      }
                      placeholder="/path/to/disk.img"
                      helperText="Path to disk image on the host node"
                    />
                  </Grid>
                )}

                {diskFormData.sourceType === 'containerPath' && (
                  <Grid item xs={12}>
                    <Alert severity="info" variant="filled" sx={{ mb: 1.5 }}>
                      <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5 }}>
                        ContainerPath exposes a virt-launcher pod path to the VM via virtiofs.
                      </Typography>
                      <Typography variant="body2">
                        The path must correspond to an <strong>existing volumeMount</strong> in the
                        virt-launcher compute container. This is typically injected by a mutating
                        webhook (AWS IRSA, GCP Workload Identity, Vault Agent, etc.).
                      </Typography>
                      <Typography variant="body2" sx={{ mt: 0.5 }}>
                        Reserved paths are blocked: <code>/var/run/kubevirt</code>,{' '}
                        <code>/var/run/libvirt</code>
                      </Typography>
                    </Alert>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      Container Path
                    </Typography>
                    <TextField
                      fullWidth
                      size="small"
                      disabled={lockDiskStorage}
                      value={diskFormData.sourceDetail || ''}
                      onChange={e =>
                        setDiskFormData({ ...diskFormData, sourceDetail: e.target.value })
                      }
                      placeholder="/var/run/secrets/cloud-provider/token"
                      helperText="Mounted as read-only virtiofs filesystem inside the guest VM."
                    />
                  </Grid>
                )}

                {(diskFormData.sourceType === 'empty' || diskFormData.sourceType === 'blank') && (
                  <>
                    <Grid item xs={4}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Size
                      </Typography>
                      <TextField
                        fullWidth
                        size="small"
                        disabled={lockDiskStorage}
                        value={diskFormData.size?.replace(/[^0-9]/g, '') || '10'}
                        onChange={e => {
                          const unit = diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi';
                          setDiskFormData({ ...diskFormData, size: `${e.target.value}${unit}` });
                        }}
                        type="number"
                      />
                    </Grid>
                    <Grid item xs={2}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Unit
                      </Typography>
                      <FormControl fullWidth size="small">
                        <Select
                          disabled={lockDiskStorage}
                          value={diskFormData.size?.match(/[A-Za-z]+$/)?.[0] || 'Gi'}
                          onChange={e => {
                            const num = diskFormData.size?.replace(/[^0-9]/g, '') || '10';
                            setDiskFormData({ ...diskFormData, size: `${num}${e.target.value}` });
                          }}
                        >
                          <MenuItem value="Mi">MiB</MenuItem>
                          <MenuItem value="Gi">GiB</MenuItem>
                          <MenuItem value="Ti">TiB</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>
                  </>
                )}

                <Grid item xs={6}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Interface
                  </Typography>
                  <FormControl fullWidth size="small">
                    <Select
                      value={diskFormData.bus}
                      onChange={e =>
                        setDiskFormData({
                          ...diskFormData,
                          bus: e.target.value as 'virtio' | 'sata' | 'scsi',
                        })
                      }
                    >
                      {/* A CD-ROM cannot use the virtio bus */}
                      {diskFormData.deviceKind !== 'cdrom' && (
                        <MenuItem value="virtio">VirtIO</MenuItem>
                      )}
                      <MenuItem value="sata">SATA</MenuItem>
                      <MenuItem value="scsi">SCSI</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                {editMode && editedDisk && diskFormData.bus !== editedDisk.bus && (
                  <Grid item xs={12}>
                    <Alert severity="warning">
                      The guest will see this disk on a {diskFormData.bus.toUpperCase()} controller
                      after the next start. It needs a driver for that bus (Windows: install the
                      virtio drivers before moving a disk to VirtIO), and names like /dev/vda or
                      /dev/sda change, so fstab entries that use them may break.
                      {editedIsOsDisk && ' If the driver is missing, the VM will not boot.'}
                    </Alert>
                  </Grid>
                )}

                {/* Storage-related fields for types that create new storage */}
                {['blank', 'snapshot', 'clone', 'dataVolume'].includes(diskFormData.sourceType) && (
                  <>
                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Storage Class (optional) <InfoTooltip text={TOOLTIPS.storageClass} />
                      </Typography>
                      <Autocomplete
                        fullWidth
                        size="small"
                        options={storageClasses}
                        disabled={lockDiskStorage}
                        value={diskFormData.storageClass || ''}
                        onChange={(_, newValue) =>
                          setDiskFormData({ ...diskFormData, storageClass: newValue || undefined })
                        }
                        renderInput={params => (
                          <TextField
                            {...params}
                            placeholder="Cluster default"
                            helperText="Leave empty to use the cluster default"
                          />
                        )}
                      />
                    </Grid>

                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Access Mode <InfoTooltip text={TOOLTIPS.accessModeRWO} />
                      </Typography>
                      <FormControl fullWidth size="small">
                        <Select
                          disabled={lockDiskStorage}
                          value={diskFormData.accessMode || ''}
                          displayEmpty
                          onChange={e =>
                            setDiskFormData({
                              ...diskFormData,
                              accessMode: (e.target.value ||
                                undefined) as AdditionalDisk['accessMode'],
                            })
                          }
                        >
                          <MenuItem value="">Storage class default</MenuItem>
                          <MenuItem value="ReadWriteOnce">ReadWriteOnce (RWO)</MenuItem>
                          <MenuItem value="ReadWriteMany">ReadWriteMany (RWX)</MenuItem>
                          <MenuItem value="ReadOnlyMany">ReadOnlyMany (ROX)</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>

                    <Grid item xs={6}>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 0.5, display: 'block' }}
                      >
                        Volume Mode <InfoTooltip text={TOOLTIPS.volumeModeFilesystem} />
                      </Typography>
                      <FormControl fullWidth size="small">
                        <Select
                          disabled={lockDiskStorage}
                          value={diskFormData.volumeMode || ''}
                          displayEmpty
                          onChange={e =>
                            setDiskFormData({
                              ...diskFormData,
                              volumeMode: (e.target.value ||
                                undefined) as AdditionalDisk['volumeMode'],
                            })
                          }
                        >
                          <MenuItem value="">Storage class default</MenuItem>
                          <MenuItem value="Filesystem">Filesystem</MenuItem>
                          <MenuItem value="Block">Block</MenuItem>
                        </Select>
                      </FormControl>
                    </Grid>

                    <Grid item xs={6}>
                      <FormControlLabel
                        control={
                          <Checkbox
                            disabled={lockDiskStorage}
                            checked={diskFormData.preallocation || false}
                            onChange={e =>
                              setDiskFormData({ ...diskFormData, preallocation: e.target.checked })
                            }
                          />
                        }
                        label={
                          <>
                            Thick Provisioning (Preallocation){' '}
                            <InfoTooltip text={TOOLTIPS.preallocation} />
                          </>
                        }
                      />
                    </Grid>
                  </>
                )}
              </Grid>
            </Card>
          )}

          <Divider sx={{ my: 3 }} />

          {/* ConfigMap, Secrets, Service Accounts */}
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            ConfigMaps, Secrets, Service Accounts
          </Typography>
          <Table size="small" sx={{ mb: 2, tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: '18%' }} />
              <col style={{ width: '30%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '22%' }} />
              <col style={{ width: '10%' }} />
            </colgroup>
            <TableHead>
              <TableRow>
                <TableCell>Type</TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Mode</TableCell>
                <TableCell>Serial</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {currentAdditionalDisks
                .map((disk, realIndex) => ({ disk, realIndex }))
                .filter(({ disk }) =>
                  ['configMap', 'secret', 'serviceAccount'].includes(disk.sourceType)
                )
                .map(({ disk, realIndex }) => {
                  const availableNames =
                    disk.sourceType === 'configMap'
                      ? configMaps
                      : disk.sourceType === 'secret'
                      ? secrets
                      : serviceAccounts;

                  return (
                    <TableRow key={realIndex}>
                      <TableCell>
                        <FormControl fullWidth size="small">
                          <Select
                            value={disk.sourceType}
                            onChange={e =>
                              updateDisk(realIndex, {
                                sourceType: e.target.value as
                                  | 'configMap'
                                  | 'secret'
                                  | 'serviceAccount',
                                sourceDetail: undefined,
                              })
                            }
                          >
                            <MenuItem value="configMap">ConfigMap</MenuItem>
                            <MenuItem value="secret">Secret</MenuItem>
                            <MenuItem value="serviceAccount">ServiceAccount</MenuItem>
                          </Select>
                        </FormControl>
                      </TableCell>
                      <TableCell>
                        <Autocomplete
                          fullWidth
                          size="small"
                          options={availableNames}
                          value={disk.sourceDetail || ''}
                          onChange={(_, newValue) =>
                            updateDisk(realIndex, { sourceDetail: newValue || undefined })
                          }
                          renderInput={params => <TextField {...params} placeholder="Select..." />}
                        />
                      </TableCell>
                      <TableCell>
                        <FormControl fullWidth size="small">
                          <Select
                            value={disk.volumeMode || 'Filesystem'}
                            onChange={e => {
                              updateDisk(realIndex, {
                                volumeMode: e.target.value as 'Filesystem' | 'Block',
                                // When switching to Block, ensure we have a serial (use existing or sanitized name)
                                serial:
                                  e.target.value === 'Filesystem'
                                    ? undefined
                                    : disk.serial || disk.name.replace(/-/g, ''),
                              });
                            }}
                          >
                            <MenuItem value="Filesystem">Filesystem</MenuItem>
                            <MenuItem value="Block">Disk</MenuItem>
                          </Select>
                        </FormControl>
                      </TableCell>
                      <TableCell>
                        {disk.volumeMode === 'Block' ? (
                          <TextField
                            fullWidth
                            size="small"
                            value={disk.serial || ''}
                            onChange={e => updateDisk(realIndex, { serial: e.target.value })}
                            placeholder="Serial number"
                          />
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            -
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <IconButton
                          size="small"
                          onClick={() => removeDisk(realIndex)}
                          disabled={showDiskForm}
                        >
                          <Icon icon="mdi:delete" />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  );
                })}
              {currentAdditionalDisks.filter(d =>
                ['configMap', 'secret', 'serviceAccount'].includes(d.sourceType)
              ).length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} align="center">
                    <Typography variant="body2" color="text.secondary">
                      No special volumes added yet
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          <Button
            startIcon={<Icon icon="mdi:plus" />}
            onClick={addSpecialVolume}
            variant="outlined"
          >
            Add ConfigMap/Secret/ServiceAccount
          </Button>
        </AccordionDetails>
      </Accordion>

      {/* Devices Section (GPU / PCI Passthrough) */}
      {allPermittedDeviceNames.length > 0 && (
        <Accordion sx={{ borderLeft: '3px solid #4caf50' }}>
          <AccordionSummary
            expandIcon={<Icon icon="mdi:chevron-down" />}
            sx={{ bgcolor: 'rgba(76, 175, 80, 0.06)' }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Icon icon="mdi:expansion-card" color="#4caf50" />
              <Typography variant="h6">Devices</Typography>
              {(() => {
                const total =
                  (resource.spec?.template?.spec?.domain?.devices?.gpus || []).length +
                  (resource.spec?.template?.spec?.domain?.devices?.hostDevices || []).length;
                return total > 0 ? (
                  <Chip
                    label={total}
                    size="small"
                    sx={{ height: 20, bgcolor: '#4caf50', color: 'white' }}
                  />
                ) : null;
              })()}
            </Box>
          </AccordionSummary>
          <AccordionDetails>
            <Typography variant="body2" color="text.secondary" mb={2}>
              Assign GPUs and PCI host devices from the cluster&apos;s permitted devices list.
              Configure permitted devices in Settings.
            </Typography>

            {/* GPUs — always available (GPU feature gate is GA) */}
            <Typography variant="subtitle2" fontWeight={600} mb={1}>
              <Icon
                icon="mdi:video"
                width={16}
                style={{ verticalAlign: 'middle', marginRight: 4 }}
              />
              GPUs
            </Typography>
            {(
              (resource.spec?.template?.spec?.domain?.devices?.gpus || []) as Array<{
                name: string;
                deviceName: string;
              }>
            ).map((gpu, idx) => (
              <Box key={idx} display="flex" alignItems="center" gap={1} mb={1}>
                <Chip label={gpu.name} size="small" />
                <Typography variant="body2" color="text.secondary">
                  {gpu.deviceName}
                </Typography>
                <IconButton
                  size="small"
                  color="error"
                  onClick={() => {
                    const gpus = [...(resource.spec?.template?.spec?.domain?.devices?.gpus || [])];
                    gpus.splice(idx, 1);
                    updateDevices({ gpus });
                  }}
                >
                  <Icon icon="mdi:delete" width={16} />
                </IconButton>
              </Box>
            ))}
            <Grid container spacing={2} alignItems="flex-end" mb={3}>
              <Grid item xs={5}>
                <TextField
                  fullWidth
                  size="small"
                  label="Name"
                  placeholder="e.g., gpu1"
                  value={newGpu.name}
                  onChange={e => setNewGpu({ ...newGpu, name: e.target.value })}
                />
              </Grid>
              <Grid item xs={5}>
                <TextField
                  fullWidth
                  size="small"
                  select
                  label="Device"
                  value={newGpu.deviceName}
                  onChange={e => setNewGpu({ ...newGpu, deviceName: e.target.value })}
                >
                  <MenuItem value="" disabled>
                    Select a permitted device
                  </MenuItem>
                  {allPermittedDeviceNames.map(n => (
                    <MenuItem key={n} value={n}>
                      {n}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>
              <Grid item xs={2}>
                <Button
                  fullWidth
                  variant="outlined"
                  size="small"
                  startIcon={<Icon icon="mdi:plus" />}
                  disabled={!newGpu.name || !newGpu.deviceName}
                  onClick={() => {
                    const gpus = [
                      ...(resource.spec?.template?.spec?.domain?.devices?.gpus || []),
                      { name: newGpu.name.trim(), deviceName: newGpu.deviceName },
                    ];
                    updateDevices({ gpus });
                    setNewGpu({ name: '', deviceName: '' });
                  }}
                >
                  Add
                </Button>
              </Grid>
            </Grid>

            <Divider sx={{ my: 2 }} />

            {/* Host Devices — gated on HostDevices feature gate (Alpha) */}
            {hostDevicesEnabled && (
              <>
                <Typography variant="subtitle2" fontWeight={600} mb={1}>
                  <Icon
                    icon="mdi:expansion-card-variant"
                    width={16}
                    style={{ verticalAlign: 'middle', marginRight: 4 }}
                  />
                  Host Devices
                </Typography>
                {(
                  (resource.spec?.template?.spec?.domain?.devices?.hostDevices || []) as Array<{
                    name: string;
                    deviceName: string;
                  }>
                ).map((dev, idx) => (
                  <Box key={idx} display="flex" alignItems="center" gap={1} mb={1}>
                    <Chip label={dev.name} size="small" />
                    <Typography variant="body2" color="text.secondary">
                      {dev.deviceName}
                    </Typography>
                    <IconButton
                      size="small"
                      color="error"
                      onClick={() => {
                        const hostDevices = [
                          ...(resource.spec?.template?.spec?.domain?.devices?.hostDevices || []),
                        ];
                        hostDevices.splice(idx, 1);
                        updateDevices({ hostDevices });
                      }}
                    >
                      <Icon icon="mdi:delete" width={16} />
                    </IconButton>
                  </Box>
                ))}
                <Grid container spacing={2} alignItems="flex-end">
                  <Grid item xs={5}>
                    <TextField
                      fullWidth
                      size="small"
                      label="Name"
                      placeholder="e.g., qat1"
                      value={newHostDev.name}
                      onChange={e => setNewHostDev({ ...newHostDev, name: e.target.value })}
                    />
                  </Grid>
                  <Grid item xs={5}>
                    <TextField
                      fullWidth
                      size="small"
                      select
                      label="Device"
                      value={newHostDev.deviceName}
                      onChange={e => setNewHostDev({ ...newHostDev, deviceName: e.target.value })}
                    >
                      <MenuItem value="" disabled>
                        Select a permitted device
                      </MenuItem>
                      {allPermittedDeviceNames.map(n => (
                        <MenuItem key={n} value={n}>
                          {n}
                        </MenuItem>
                      ))}
                    </TextField>
                  </Grid>
                  <Grid item xs={2}>
                    <Button
                      fullWidth
                      variant="outlined"
                      size="small"
                      startIcon={<Icon icon="mdi:plus" />}
                      disabled={!newHostDev.name || !newHostDev.deviceName}
                      onClick={() => {
                        const hostDevices = [
                          ...(resource.spec?.template?.spec?.domain?.devices?.hostDevices || []),
                          { name: newHostDev.name.trim(), deviceName: newHostDev.deviceName },
                        ];
                        updateDevices({ hostDevices });
                        setNewHostDev({ name: '', deviceName: '' });
                      }}
                    >
                      Add
                    </Button>
                  </Grid>
                </Grid>
              </>
            )}
          </AccordionDetails>
        </Accordion>
      )}

      {/* Scheduling Section */}
      <Accordion sx={{ borderLeft: '3px solid #00bcd4' }}>
        <AccordionSummary
          expandIcon={<Icon icon="mdi:chevron-down" />}
          sx={{ bgcolor: 'rgba(0, 188, 212, 0.06)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon icon="mdi:calendar-clock" color="#00bcd4" />
            <Typography variant="h6">Scheduling</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          {/* Node Selector */}
          <Typography variant="subtitle2" sx={{ mb: 2 }}>
            Node Selector
          </Typography>
          {currentNodeSelectors.map((selector, index) => (
            <Grid container spacing={2} key={index} sx={{ mb: 2 }}>
              <Grid item xs={5}>
                <TextField
                  fullWidth
                  size="small"
                  label="Label Key"
                  value={selector.key}
                  onChange={e => {
                    const newSelectors = [...currentNodeSelectors];
                    newSelectors[index].key = e.target.value;
                    handleNodeSelectorsChange(newSelectors);
                  }}
                />
              </Grid>
              <Grid item xs={5}>
                <TextField
                  fullWidth
                  size="small"
                  label="Label Value"
                  value={selector.value}
                  onChange={e => {
                    const newSelectors = [...currentNodeSelectors];
                    newSelectors[index].value = e.target.value;
                    handleNodeSelectorsChange(newSelectors);
                  }}
                />
              </Grid>
              <Grid item xs={2}>
                <IconButton
                  size="small"
                  onClick={() =>
                    handleNodeSelectorsChange(currentNodeSelectors.filter((_, i) => i !== index))
                  }
                  color="error"
                >
                  <Icon icon="mdi:delete" />
                </IconButton>
              </Grid>
            </Grid>
          ))}
          <Button
            startIcon={<Icon icon="mdi:plus" />}
            onClick={() =>
              handleNodeSelectorsChange([...currentNodeSelectors, { key: '', value: '' }])
            }
            variant="outlined"
            size="small"
            sx={{ mb: 3 }}
          >
            Add Node Selector
          </Button>

          <Divider sx={{ my: 3 }} />

          {/* Tolerations */}
          <Typography variant="subtitle2" sx={{ mb: 2 }}>
            Tolerations
          </Typography>
          {currentTolerations.map((toleration, index) => (
            <Card key={index} sx={{ mb: 2, p: 2, bgcolor: 'action.hover' }}>
              <Grid container spacing={2}>
                <Grid item xs={5}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Taint Key"
                    value={toleration.key}
                    onChange={e => {
                      const newTolerations = [...currentTolerations];
                      newTolerations[index].key = e.target.value;
                      handleTolerationsChange(newTolerations);
                    }}
                  />
                </Grid>
                <Grid item xs={5}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Taint Value"
                    value={toleration.value}
                    onChange={e => {
                      const newTolerations = [...currentTolerations];
                      newTolerations[index].value = e.target.value;
                      handleTolerationsChange(newTolerations);
                    }}
                  />
                </Grid>
                <Grid item xs={2}>
                  <IconButton
                    size="small"
                    onClick={() =>
                      handleTolerationsChange(currentTolerations.filter((_, i) => i !== index))
                    }
                    color="error"
                  >
                    <Icon icon="mdi:delete" />
                  </IconButton>
                </Grid>
                <Grid item xs={12}>
                  <FormControl fullWidth size="small">
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ mb: 0.5, display: 'block' }}
                    >
                      Effect
                    </Typography>
                    <Select
                      value={toleration.effect}
                      onChange={e => {
                        const newTolerations = [...currentTolerations];
                        newTolerations[index].effect = e.target.value as
                          | 'NoSchedule'
                          | 'PreferNoSchedule'
                          | 'NoExecute';
                        handleTolerationsChange(newTolerations);
                      }}
                    >
                      <MenuItem value="NoSchedule">NoSchedule</MenuItem>
                      <MenuItem value="PreferNoSchedule">PreferNoSchedule</MenuItem>
                      <MenuItem value="NoExecute">NoExecute</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
              </Grid>
            </Card>
          ))}
          <Button
            startIcon={<Icon icon="mdi:plus" />}
            onClick={() =>
              handleTolerationsChange([
                ...currentTolerations,
                { key: '', value: '', effect: 'NoSchedule' },
              ])
            }
            variant="outlined"
            size="small"
            sx={{ mb: 3 }}
          >
            Add Toleration
          </Button>

          <Divider sx={{ my: 3 }} />

          {/* Affinity Rules */}
          <Typography variant="subtitle2" sx={{ mb: 2 }}>
            Affinity Rules
          </Typography>
          {currentAffinityRules.map((rule, ruleIndex) => (
            <Card key={ruleIndex} sx={{ mb: 2, p: 2, border: '1px solid', borderColor: 'divider' }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  mb: 2,
                }}
              >
                <Typography variant="body2" fontWeight="bold">
                  Affinity Rule #{ruleIndex + 1}
                </Typography>
                <IconButton
                  size="small"
                  onClick={() =>
                    handleAffinityChange(currentAffinityRules.filter((_, i) => i !== ruleIndex))
                  }
                  color="error"
                >
                  <Icon icon="mdi:delete" />
                </IconButton>
              </Box>

              <Grid container spacing={2}>
                {/* Type Selection */}
                <Grid item xs={6}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Type
                  </Typography>
                  <FormControl fullWidth size="small">
                    <Select
                      value={rule.type}
                      onChange={e => {
                        const newRules = [...currentAffinityRules];
                        newRules[ruleIndex] = {
                          type: e.target.value as AffinityRule['type'],
                          condition: rule.condition,
                          weight: rule.weight,
                        };
                        handleAffinityChange(newRules);
                      }}
                    >
                      <MenuItem value="nodeAffinity">Node Affinity</MenuItem>
                      <MenuItem value="podAffinity">Pod Affinity</MenuItem>
                      <MenuItem value="podAntiAffinity">Pod Anti-Affinity</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                {/* Condition Selection */}
                <Grid item xs={6}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mb: 0.5, display: 'block' }}
                  >
                    Condition
                  </Typography>
                  <FormControl fullWidth size="small">
                    <Select
                      value={rule.condition}
                      onChange={e => {
                        const newRules = [...currentAffinityRules];
                        newRules[ruleIndex].condition = e.target.value as 'required' | 'preferred';
                        handleAffinityChange(newRules);
                      }}
                    >
                      <MenuItem value="required">Required</MenuItem>
                      <MenuItem value="preferred">Preferred</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                {/* Weight for Preferred */}
                {rule.condition === 'preferred' && (
                  <Grid item xs={12}>
                    <TextField
                      fullWidth
                      size="small"
                      type="number"
                      label="Weight (1-100)"
                      value={rule.weight || 1}
                      onChange={e => {
                        const newRules = [...currentAffinityRules];
                        newRules[ruleIndex].weight = parseInt(e.target.value) || 1;
                        handleAffinityChange(newRules);
                      }}
                      inputProps={{ min: 1, max: 100 }}
                    />
                  </Grid>
                )}

                <Grid item xs={12}>
                  <Divider />
                </Grid>

                {/* Pod Affinity / Anti-Affinity Fields */}
                {(rule.type === 'podAffinity' || rule.type === 'podAntiAffinity') && (
                  <>
                    <Grid item xs={12}>
                      <TextField
                        fullWidth
                        size="small"
                        label="Topology Key *"
                        value={rule.topologyKey || ''}
                        onChange={e => {
                          const newRules = [...currentAffinityRules];
                          newRules[ruleIndex].topologyKey = e.target.value;
                          handleAffinityChange(newRules);
                        }}
                        placeholder="e.g., kubernetes.io/hostname"
                        helperText="Pods will be co-located (or separated) based on this topology domain"
                      />
                    </Grid>

                    <Grid item xs={12}>
                      <Typography variant="body2" fontWeight="medium" sx={{ mb: 1, mt: 1 }}>
                        Match Pod Labels
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ mb: 1, display: 'block' }}
                      >
                        Complex nested structure - simplified for now. Full implementation pending.
                      </Typography>
                    </Grid>
                  </>
                )}

                {/* Node Affinity Fields */}
                {rule.type === 'nodeAffinity' && (
                  <Grid item xs={12}>
                    <Typography variant="body2" fontWeight="medium" sx={{ mb: 1 }}>
                      Match Node Labels
                    </Typography>
                    {(rule.nodeLabels || []).map((label, labelIndex) => (
                      <Grid container spacing={2} key={labelIndex} sx={{ mb: 2 }}>
                        <Grid item xs={3}>
                          <Autocomplete
                            freeSolo
                            fullWidth
                            size="small"
                            options={nodeLabels}
                            value={label.key}
                            onChange={(_, newValue) => {
                              const newRules = [...currentAffinityRules];
                              const newLabels = [...(newRules[ruleIndex].nodeLabels || [])];
                              newLabels[labelIndex] = {
                                ...newLabels[labelIndex],
                                key: newValue || '',
                              };
                              newRules[ruleIndex].nodeLabels = newLabels;
                              handleAffinityChange(newRules);
                            }}
                            renderInput={params => (
                              <TextField {...params} placeholder="Label key" />
                            )}
                          />
                        </Grid>
                        <Grid item xs={3}>
                          <Select
                            fullWidth
                            size="small"
                            value={label.operator || 'In'}
                            onChange={e => {
                              const newRules = [...currentAffinityRules];
                              const newLabels = [...(newRules[ruleIndex].nodeLabels || [])];
                              newLabels[labelIndex] = {
                                ...newLabels[labelIndex],
                                operator: e.target.value,
                              };
                              newRules[ruleIndex].nodeLabels = newLabels;
                              handleAffinityChange(newRules);
                            }}
                          >
                            <MenuItem value="In">In</MenuItem>
                            <MenuItem value="NotIn">NotIn</MenuItem>
                            <MenuItem value="Exists">Exists</MenuItem>
                            <MenuItem value="DoesNotExist">DoesNotExist</MenuItem>
                            <MenuItem value="Gt">Gt</MenuItem>
                            <MenuItem value="Lt">Lt</MenuItem>
                          </Select>
                        </Grid>
                        <Grid item xs={5}>
                          <TextField
                            fullWidth
                            size="small"
                            placeholder="value1,value2,..."
                            value={(label.values || []).join(',')}
                            onChange={e => {
                              const newRules = [...currentAffinityRules];
                              const newLabels = [...(newRules[ruleIndex].nodeLabels || [])];
                              newLabels[labelIndex] = {
                                ...newLabels[labelIndex],
                                values: e.target.value
                                  ? e.target.value.split(',').map(v => v.trim())
                                  : [],
                              };
                              newRules[ruleIndex].nodeLabels = newLabels;
                              handleAffinityChange(newRules);
                            }}
                            disabled={
                              label.operator === 'Exists' || label.operator === 'DoesNotExist'
                            }
                            helperText={
                              label.operator === 'Exists' || label.operator === 'DoesNotExist'
                                ? 'Values not needed for this operator'
                                : 'Comma-separated values'
                            }
                          />
                        </Grid>
                        <Grid item xs={1}>
                          <IconButton
                            size="small"
                            onClick={() => {
                              const newRules = [...currentAffinityRules];
                              newRules[ruleIndex].nodeLabels = (
                                newRules[ruleIndex].nodeLabels || []
                              ).filter((_, i) => i !== labelIndex);
                              handleAffinityChange(newRules);
                            }}
                            color="error"
                          >
                            <Icon icon="mdi:delete" />
                          </IconButton>
                        </Grid>
                      </Grid>
                    ))}
                    <Button
                      startIcon={<Icon icon="mdi:plus" />}
                      onClick={() => {
                        const newRules = [...currentAffinityRules];
                        if (!newRules[ruleIndex].nodeLabels) {
                          newRules[ruleIndex].nodeLabels = [];
                        }
                        newRules[ruleIndex].nodeLabels.push({
                          key: '',
                          operator: 'In',
                          values: [],
                        });
                        handleAffinityChange(newRules);
                      }}
                      variant="text"
                      size="small"
                      sx={{ mb: 2 }}
                    >
                      Add Label Match
                    </Button>
                  </Grid>
                )}
              </Grid>
            </Card>
          ))}
          <Button
            startIcon={<Icon icon="mdi:plus" />}
            onClick={() =>
              handleAffinityChange([
                ...currentAffinityRules,
                { type: 'nodeAffinity', condition: 'required' },
              ])
            }
            variant="outlined"
            size="small"
            sx={{ mb: 3 }}
          >
            Add Affinity Rule
          </Button>

          <Divider sx={{ my: 3 }} />

          {/* Eviction Strategy */}
          <Typography variant="subtitle2" sx={{ mb: 2 }}>
            Eviction Strategy
          </Typography>
          <FormControlLabel
            control={
              <Checkbox
                checked={enableLiveMigrate}
                onChange={e => handleEvictionStrategyChange(e.target.checked)}
              />
            }
            label={
              <>
                Enable Live Migration on eviction <InfoTooltip text={TOOLTIPS.evictionStrategy} />
              </>
            }
            sx={{ mb: 2 }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
            When enabled, VMs will be live migrated to another node instead of being terminated
          </Typography>
        </AccordionDetails>
      </Accordion>

      {/* Advanced Details Section */}
      <Accordion sx={{ borderLeft: '3px solid #607d8b' }}>
        <AccordionSummary
          expandIcon={<Icon icon="mdi:chevron-down" />}
          sx={{ bgcolor: 'rgba(96, 125, 139, 0.06)' }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Icon icon="mdi:cog-outline" color="#607d8b" />
            <Typography variant="h6">Advanced Details</Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          {!editMode && (
            <>
              <FormControl component="fieldset" sx={{ mb: 3 }}>
                <FormLabel component="legend">
                  Start VM after creation <InfoTooltip text={TOOLTIPS.runStrategyAlways} />
                </FormLabel>
                <RadioGroup
                  row
                  value={runStrategy}
                  onChange={e => handleRunStrategyChange(e.target.value as 'Always' | 'Halted')}
                >
                  <FormControlLabel value="Always" control={<Radio />} label="Yes" />
                  <FormControlLabel value="Halted" control={<Radio />} label="No" />
                </RadioGroup>
              </FormControl>

              <Divider sx={{ my: 3 }} />
            </>
          )}

          {hasFeature('rebootPolicy') && (
            <FormControl component="fieldset" sx={{ mb: 3 }}>
              <FormLabel component="legend">
                Reboot Policy{' '}
                <InfoTooltip text="Controls what happens when the guest OS reboots. 'Reboot' allows silent reboots. 'Terminate' stops the VMI so it can be recreated with updated configuration." />
              </FormLabel>
              <RadioGroup
                row
                value={rebootPolicy}
                onChange={e => handleRebootPolicyChange(e.target.value as 'Reboot' | 'Terminate')}
              >
                <FormControlLabel value="Reboot" control={<Radio />} label="Reboot (default)" />
                <FormControlLabel value="Terminate" control={<Radio />} label="Terminate" />
              </RadioGroup>
            </FormControl>
          )}

          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Virtual Hardware
            </Typography>

            {/* Guest Architecture */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                Architecture
              </Typography>
              <Select
                size="small"
                value={architecture}
                onChange={e => handleArchitectureChange(e.target.value as VMArchitecture)}
              >
                {VM_ARCHITECTURES.map(option => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                Sets the guest architecture and filters architecture-specific CPU and machine
                models.
              </Typography>
            </FormControl>

            {/* Firmware/BIOS */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                Firmware
              </Typography>
              <Select
                size="small"
                value={firmwareType}
                onChange={e =>
                  handleFirmwareChange(e.target.value as 'bios' | 'uefi' | 'uefi-secure')
                }
              >
                <MenuItem value="bios">BIOS Legacy</MenuItem>
                <MenuItem value="uefi">UEFI</MenuItem>
                <MenuItem value="uefi-secure">UEFI with Secure Boot</MenuItem>
              </Select>
            </FormControl>

            {/* Persistent UEFI variables — only shown when firmware is UEFI */}
            {isUefi && (
              <Box sx={{ mb: 2 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={enableEfiPersistent}
                      onChange={e => handleEfiPersistentChange(e.target.checked)}
                    />
                  }
                  label={
                    <>
                      Persist UEFI variables <InfoTooltip text={TOOLTIPS.persistUefiVars} />
                    </>
                  }
                />
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', ml: 4 }}
                >
                  Saves EFI variable store to a persistent volume — preserves boot order, Secure
                  Boot keys, and other UEFI settings across reboots
                </Typography>
              </Box>
            )}

            {/* CPU Model */}
            {supportsCPUModelSelection(architecture) && (
              <FormControl fullWidth sx={{ mb: 2 }}>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ mb: 0.5, display: 'block' }}
                >
                  CPU Model (optional)
                </Typography>
                <Select
                  size="small"
                  value={cpuModel}
                  onChange={e => handleCpuModelChange(e.target.value)}
                  displayEmpty
                >
                  <MenuItem value="">Default</MenuItem>
                  <MenuItem value="host-passthrough">
                    host-passthrough (Direct passthrough)
                  </MenuItem>
                  <MenuItem value="host-model">host-model (Host-like model)</MenuItem>
                  {currentCpuModelUnavailable && (
                    <MenuItem value={cpuModel}>{cpuModel} (currently configured)</MenuItem>
                  )}
                  {availableCpuModels.length > 0 && (
                    <MenuItem disabled>───── Available on {architecture} nodes ─────</MenuItem>
                  )}
                  {availableCpuModels.map(model => (
                    <MenuItem key={model} value={model}>
                      {model}
                    </MenuItem>
                  ))}
                </Select>
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                  {cpuModelsLoading
                    ? 'Loading named CPU models from cluster nodes…'
                    : cpuModelsError
                    ? 'Named CPU models could not be loaded from cluster nodes.'
                    : availableCpuModels.length === 0
                    ? `No named CPU models are advertised by ${architecture} nodes.`
                    : 'Named CPU models are loaded from matching cluster nodes.'}
                </Typography>
              </FormControl>
            )}

            {/* Nested Virtualization */}
            {architecture === 'amd64' && (
              <Box sx={{ mb: 2 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={enableNestedVirtualization}
                      onChange={e => handleNestedVirtualizationChange(e.target.checked)}
                    />
                  }
                  label="Enable Nested Virtualization"
                />
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', ml: 4 }}
                >
                  Adds the vmx (Intel) and svm (AMD) CPU features with policy: optional, so the VM
                  can run on either kind of node
                </Typography>
              </Box>
            )}
          </Box>

          {/* ── User Data ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              User Data
            </Typography>

            <FormControl component="fieldset" sx={{ mb: 3 }}>
              <FormLabel component="legend">Mode</FormLabel>
              <RadioGroup
                row
                value={userDataMode}
                onChange={e =>
                  handleUserDataModeChange(e.target.value as 'none' | 'cloudInit' | 'ignition')
                }
              >
                <FormControlLabel
                  value="none"
                  control={<Radio />}
                  label={
                    <>
                      None <InfoTooltip text={TOOLTIPS.userDataNone} />
                    </>
                  }
                />
                <FormControlLabel
                  value="cloudInit"
                  control={<Radio />}
                  label={
                    <>
                      {/* The volume type actually used: cloud-init can also be on a ConfigDrive */}
                      Cloud-Init (
                      {userDataVolume?.key === 'cloudInitConfigDrive'
                        ? 'ConfigDrive'
                        : 'NoCloud'}) <InfoTooltip text={TOOLTIPS.cloudInitNoCloud} />
                    </>
                  }
                />
                <FormControlLabel
                  value="ignition"
                  control={<Radio />}
                  label={
                    <>
                      Ignition (ConfigDrive) <InfoTooltip text={TOOLTIPS.cloudInitConfigDrive} />
                    </>
                  }
                />
              </RadioGroup>
            </FormControl>

            {userDataMode === 'none' && sshKey && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                The SSH key is passed to the guest with cloud-init (NoCloud). Choose Cloud-Init, or
                remove the SSH key: KubeVirt rejects a NoCloud SSH key without a cloud-init disk.
              </Alert>
            )}
            {userDataMode === 'cloudInit' && (
              <>
                {/* Cloud-Init User Data */}
                <Box sx={{ mb: 3 }}>
                  <Typography variant="body2" sx={{ mb: 1, fontWeight: 500 }}>
                    User Data
                  </Typography>
                  <FormControl component="fieldset" sx={{ mb: 1 }}>
                    <RadioGroup
                      row
                      value={cloudInitUserDataType}
                      onChange={e =>
                        setCloudInitUserDataType(e.target.value as 'inline' | 'base64' | 'secret')
                      }
                    >
                      <FormControlLabel value="inline" control={<Radio />} label="Inline" />
                      <FormControlLabel value="base64" control={<Radio />} label="Base64" />
                      <FormControlLabel value="secret" control={<Radio />} label="Secret" />
                    </RadioGroup>
                  </FormControl>

                  {cloudInitUserDataType === 'inline' && (
                    <TextField
                      fullWidth
                      multiline
                      rows={6}
                      value={cloudInitUserData}
                      onChange={e => handleCloudInitUserDataChange('inline', e.target.value)}
                      placeholder="#cloud-config&#10;users:&#10;  - name: admin&#10;    ssh_authorized_keys:&#10;      - ssh-rsa ..."
                      inputProps={{ maxLength: 2000 }}
                      helperText={`${cloudInitUserData.length}/2000 characters`}
                      error={cloudInitUserData.length > 2000}
                    />
                  )}

                  {cloudInitUserDataType === 'base64' && (
                    <TextField
                      fullWidth
                      value={cloudInitUserDataBase64}
                      onChange={e => handleCloudInitUserDataChange('base64', e.target.value)}
                      placeholder="Base64-encoded user data"
                      inputProps={{ maxLength: 2000 }}
                      helperText={`${cloudInitUserDataBase64.length}/2000 characters`}
                      error={cloudInitUserDataBase64.length > 2000}
                    />
                  )}

                  {cloudInitUserDataType === 'secret' && (
                    <Autocomplete
                      fullWidth
                      options={secrets}
                      value={cloudInitUserDataSecret}
                      onChange={(_, newValue) =>
                        handleCloudInitUserDataChange('secret', newValue || '')
                      }
                      renderInput={params => (
                        <TextField {...params} placeholder="Select secret..." />
                      )}
                    />
                  )}
                </Box>

                {/* Cloud-Init Network Data */}
                <Box sx={{ mb: 3 }}>
                  <Typography variant="body2" sx={{ mb: 1, fontWeight: 500 }}>
                    Network Data (optional)
                  </Typography>
                  <FormControl component="fieldset" sx={{ mb: 1 }}>
                    <RadioGroup
                      row
                      value={cloudInitNetworkDataType}
                      onChange={e =>
                        setCloudInitNetworkDataType(
                          e.target.value as 'inline' | 'base64' | 'secret'
                        )
                      }
                    >
                      <FormControlLabel value="inline" control={<Radio />} label="Inline" />
                      <FormControlLabel value="base64" control={<Radio />} label="Base64" />
                      <FormControlLabel value="secret" control={<Radio />} label="Secret" />
                    </RadioGroup>
                  </FormControl>

                  {cloudInitNetworkDataType === 'inline' && (
                    <TextField
                      fullWidth
                      multiline
                      rows={6}
                      value={cloudInitNetworkData}
                      onChange={e => handleCloudInitNetworkDataChange('inline', e.target.value)}
                      placeholder="network:&#10;  version: 1&#10;  config:&#10;    - type: physical&#10;      name: eth0"
                      inputProps={{ maxLength: 2000 }}
                      helperText={`${cloudInitNetworkData.length}/2000 characters`}
                      error={cloudInitNetworkData.length > 2000}
                    />
                  )}

                  {cloudInitNetworkDataType === 'base64' && (
                    <TextField
                      fullWidth
                      value={cloudInitNetworkDataBase64}
                      onChange={e => handleCloudInitNetworkDataChange('base64', e.target.value)}
                      placeholder="Base64-encoded network data"
                      inputProps={{ maxLength: 2000 }}
                      helperText={`${cloudInitNetworkDataBase64.length}/2000 characters`}
                      error={cloudInitNetworkDataBase64.length > 2000}
                    />
                  )}

                  {cloudInitNetworkDataType === 'secret' && (
                    <Autocomplete
                      fullWidth
                      options={secrets}
                      value={cloudInitNetworkDataSecret}
                      onChange={(_, newValue) =>
                        handleCloudInitNetworkDataChange('secret', newValue || '')
                      }
                      renderInput={params => (
                        <TextField {...params} placeholder="Select secret..." />
                      )}
                    />
                  )}
                </Box>
              </>
            )}

            {userDataMode === 'ignition' && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ mb: 1, fontWeight: 500 }}>
                  Ignition Config
                </Typography>
                <FormControl component="fieldset" sx={{ mb: 1 }}>
                  <RadioGroup
                    row
                    value={ignitionDataType}
                    onChange={e =>
                      setIgnitionDataType(e.target.value as 'inline' | 'base64' | 'secret')
                    }
                  >
                    <FormControlLabel value="inline" control={<Radio />} label="Inline" />
                    <FormControlLabel value="base64" control={<Radio />} label="Base64" />
                    <FormControlLabel value="secret" control={<Radio />} label="Secret" />
                  </RadioGroup>
                </FormControl>

                {ignitionDataType === 'inline' && (
                  <TextField
                    fullWidth
                    multiline
                    rows={8}
                    value={ignitionData}
                    onChange={e => handleIgnitionDataChange('inline', e.target.value)}
                    placeholder='{"ignition": {"version": "3.3.0"}, "passwd": {"users": [...]}}'
                    inputProps={{ maxLength: 2000 }}
                    helperText={`${ignitionData.length}/2000 characters`}
                    error={ignitionData.length > 2000}
                  />
                )}

                {ignitionDataType === 'base64' && (
                  <TextField
                    fullWidth
                    value={ignitionDataBase64}
                    onChange={e => handleIgnitionDataChange('base64', e.target.value)}
                    placeholder="Base64-encoded Ignition config"
                    inputProps={{ maxLength: 2000 }}
                    helperText={`${ignitionDataBase64.length}/2000 characters`}
                    error={ignitionDataBase64.length > 2000}
                  />
                )}

                {ignitionDataType === 'secret' && (
                  <Autocomplete
                    fullWidth
                    options={secrets}
                    value={ignitionDataSecret}
                    onChange={(_, newValue) => handleIgnitionDataChange('secret', newValue || '')}
                    renderInput={params => <TextField {...params} placeholder="Select secret..." />}
                  />
                )}
              </Box>
            )}
          </Box>

          {/* ── Hardware Configuration ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Hardware Configuration
            </Typography>

            {/* Machine Type */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                Machine Type (optional)
              </Typography>
              <Select
                size="small"
                value={machineType}
                onChange={e => handleMachineTypeChange(e.target.value)}
                displayEmpty
              >
                {machineTypeOptions.map(option => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            {/* ACPI */}
            <Box sx={{ mb: 2 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enableAcpi}
                    onChange={e => handleAcpiChange(e.target.checked)}
                  />
                }
                label="Enable ACPI"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Advanced Configuration and Power Interface - allows guest OS to communicate with
                virtual hardware for power management (shutdown/reboot/suspend)
              </Typography>
            </Box>

            {/* vTPM (Persistent TPM) */}
            <Box sx={{ mb: 2 }}>
              <FormControlLabel
                control={
                  <Checkbox checked={enableTPM} onChange={e => handleTPMChange(e.target.checked)} />
                }
                label="Enable vTPM (persistent)"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Adds a virtual Trusted Platform Module backed by a persistent volume — required for
                Windows 11, BitLocker, and measured boot. State survives reboots and migrations.
              </Typography>
            </Box>
          </Box>

          {/* ── Performance ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Performance
            </Typography>

            {/* Block Multi-Queue */}
            <Box sx={{ mb: 1 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enableBlockMultiQueue}
                    onChange={e => handleBlockMultiQueueChange(e.target.checked)}
                  />
                }
                label="Block multi-queue"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Multiple I/O queues for virtio disks — improves throughput on multi-CPU VMs with
                heavy disk I/O
              </Typography>
            </Box>

            {/* Network Interface Multi-Queue */}
            <Box sx={{ mb: 1 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enableNetMultiQueue}
                    onChange={e => handleNetMultiQueueChange(e.target.checked)}
                  />
                }
                label="Network multi-queue"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Multiple queues for virtio-net — improves network throughput on multi-CPU VMs
              </Typography>
            </Box>

            {/* I/O Threads Policy */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                I/O Threads Policy (optional)
              </Typography>
              <Select
                size="small"
                value={ioThreadsPolicy}
                onChange={e => handleIoThreadsPolicyChange(e.target.value)}
                displayEmpty
              >
                <MenuItem value="">None (default)</MenuItem>
                <MenuItem value="auto">
                  Auto — one thread per disk, shared when exceeding CPU count
                </MenuItem>
                <MenuItem value="shared">Shared — single thread for all disks</MenuItem>
              </Select>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mt: 0.5, display: 'block' }}
              >
                Dedicates threads for disk I/O, reducing CPU contention with the vCPU threads
              </Typography>
            </FormControl>
          </Box>

          {/* ── Devices ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Devices
            </Typography>

            {/* Sound Device */}
            <Box sx={{ mb: 1 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enableSound}
                    onChange={e => handleSoundChange(e.target.checked)}
                  />
                }
                label="Sound device (ICH9)"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Emulates an Intel HDA sound card — needed for desktop/VDI workloads
              </Typography>
            </Box>

            {/* Watchdog */}
            <Box sx={{ mb: 1 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enableWatchdog}
                    onChange={e => handleWatchdogChange(e.target.checked)}
                  />
                }
                label="Watchdog (i6300esb)"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Hardware watchdog timer — automatically acts if the guest OS stops responding
              </Typography>
            </Box>
            {enableWatchdog && (
              <FormControl fullWidth sx={{ mb: 2, ml: 4, maxWidth: 'calc(100% - 32px)' }}>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ mb: 0.5, display: 'block' }}
                >
                  Watchdog Action
                </Typography>
                <Select
                  size="small"
                  value={watchdogAction}
                  onChange={e => handleWatchdogActionChange(e.target.value)}
                >
                  <MenuItem value="reset">Reset — reboot the VM</MenuItem>
                  <MenuItem value="poweroff">Poweroff — force power off</MenuItem>
                  <MenuItem value="shutdown">Shutdown — graceful ACPI shutdown</MenuItem>
                </Select>
              </FormControl>
            )}

            {/* RNG Device */}
            <Box sx={{ mb: 1 }}>
              <FormControlLabel
                control={
                  <Checkbox checked={enableRng} onChange={e => handleRngChange(e.target.checked)} />
                }
                label="Virtio RNG"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Virtual random number generator — provides fast entropy from the host to the guest
              </Typography>
            </Box>

            {/* Panic Device */}
            {hasFeature('rebootPolicy') && (
              <Box sx={{ mb: 1 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={enablePanicDevice}
                      onChange={e => handlePanicDeviceChange(e.target.checked)}
                    />
                  }
                  label="Panic Device (pvpanic)"
                />
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', ml: 4 }}
                >
                  Reports guest kernel panics to KubeVirt as events. Requires{' '}
                  <code>pvpanic-isa</code> kernel module (Linux) or Hyper-V crash support (Windows).
                </Typography>
              </Box>
            )}

            {/* Downward Metrics */}
            {downwardMetricsEnabled && (
              <Box sx={{ mb: 2 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={enableDownwardMetrics}
                      onChange={e => handleDownwardMetricsChange(e.target.checked)}
                    />
                  }
                  label="Downward metrics"
                />
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', ml: 4 }}
                >
                  Exposes host metrics (CPU load, memory) to the guest via virtio-serial
                </Typography>
              </Box>
            )}
          </Box>

          {/* ── Security ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Security
            </Typography>

            {/* SMM */}
            <Box sx={{ mb: 2 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enableSmm}
                    // Secure Boot needs SMM: once on, it cannot be turned off while Secure Boot is
                    disabled={firmwareType === 'uefi-secure' && enableSmm}
                    onChange={e => handleSmmChange(e.target.checked)}
                  />
                }
                label="System Management Mode (SMM)"
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 4 }}>
                Required for UEFI Secure Boot — enables the System Management Mode firmware
                interface
              </Typography>
              {firmwareType === 'uefi-secure' && !enableSmm && (
                <Typography variant="caption" color="warning.main" sx={{ display: 'block', ml: 4 }}>
                  Secure Boot is on but SMM is not: turn SMM on, or the VM may be rejected
                </Typography>
              )}
            </Box>
          </Box>

          {/* ── Auto-Attach ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Auto-Attach Devices
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
              These devices are attached by default. Disable to remove them from the VM.
            </Typography>

            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0, mb: 2 }}>
              <Box sx={{ minWidth: 220 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={autoGraphics}
                      onChange={e =>
                        handleAutoAttachChange('autoattachGraphicsDevice', e.target.checked)
                      }
                    />
                  }
                  label="Graphics (VNC)"
                />
              </Box>
              <Box sx={{ minWidth: 220 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={autoSerial}
                      onChange={e =>
                        handleAutoAttachChange('autoattachSerialConsole', e.target.checked)
                      }
                    />
                  }
                  label="Serial console"
                />
              </Box>
              <Box sx={{ minWidth: 220 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={autoMemBalloon}
                      onChange={e =>
                        handleAutoAttachChange('autoattachMemBalloon', e.target.checked)
                      }
                    />
                  }
                  label={
                    <>
                      Memory balloon <InfoTooltip text={TOOLTIPS.memoryBalloon} />
                    </>
                  }
                />
              </Box>
              <Box sx={{ minWidth: 220 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={autoPodInterface}
                      onChange={e =>
                        handleAutoAttachChange('autoattachPodInterface', e.target.checked)
                      }
                    />
                  }
                  label={
                    <>
                      Pod network <InfoTooltip text={TOOLTIPS.networkPod} />
                    </>
                  }
                />
              </Box>
              {vsockEnabled && (
                <Box sx={{ minWidth: 220 }}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={autoVSOCK}
                        onChange={e => handleAutoAttachChange('autoattachVSOCK', e.target.checked)}
                      />
                    }
                    label={
                      <>
                        VSOCK <InfoTooltip text={TOOLTIPS.vsock} />
                      </>
                    }
                  />
                </Box>
              )}
              <Box sx={{ minWidth: 220 }}>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={autoInputDevice}
                      onChange={e =>
                        handleAutoAttachChange('autoattachInputDevice', e.target.checked)
                      }
                    />
                  }
                  label={
                    <>
                      Input device <InfoTooltip text={TOOLTIPS.inputDevice} />
                    </>
                  }
                />
              </Box>
            </Box>
          </Box>

          {/* ── Scheduling ── */}
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 2,
              p: 2.5,
              mb: 3,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 700 }}>
              Scheduling
            </Typography>

            {/* Priority Class */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                Priority Class (optional)
              </Typography>
              <Select
                size="small"
                value={priorityClassName}
                onChange={e => handlePriorityClassChange(e.target.value)}
                displayEmpty
              >
                <MenuItem value="">None (default)</MenuItem>
                <MenuItem value="system-cluster-critical">system-cluster-critical</MenuItem>
                <MenuItem value="system-node-critical">system-node-critical</MenuItem>
              </Select>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mt: 0.5, display: 'block' }}
              >
                Kubernetes scheduling priority — higher priority VMs are scheduled first and less
                likely to be evicted
              </Typography>
            </FormControl>

            {/* Timezone */}
            <FormControl fullWidth sx={{ mb: 2 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ mb: 0.5, display: 'block' }}
              >
                Timezone (optional)
              </Typography>
              <Select
                size="small"
                value={timezone}
                onChange={e => handleTimezoneChange(e.target.value)}
                displayEmpty
              >
                <MenuItem value="">UTC (default)</MenuItem>
                <MenuItem disabled>───── Americas ─────</MenuItem>
                <MenuItem value="America/New_York">America/New_York (EST/EDT)</MenuItem>
                <MenuItem value="America/Chicago">America/Chicago (CST/CDT)</MenuItem>
                <MenuItem value="America/Denver">America/Denver (MST/MDT)</MenuItem>
                <MenuItem value="America/Los_Angeles">America/Los_Angeles (PST/PDT)</MenuItem>
                <MenuItem value="America/Toronto">America/Toronto</MenuItem>
                <MenuItem value="America/Mexico_City">America/Mexico_City</MenuItem>
                <MenuItem value="America/Sao_Paulo">America/Sao_Paulo</MenuItem>
                <MenuItem value="America/Buenos_Aires">America/Buenos_Aires</MenuItem>
                <MenuItem disabled>───── Europe ─────</MenuItem>
                <MenuItem value="Europe/London">Europe/London (GMT/BST)</MenuItem>
                <MenuItem value="Europe/Paris">Europe/Paris (CET/CEST)</MenuItem>
                <MenuItem value="Europe/Berlin">Europe/Berlin</MenuItem>
                <MenuItem value="Europe/Rome">Europe/Rome</MenuItem>
                <MenuItem value="Europe/Madrid">Europe/Madrid</MenuItem>
                <MenuItem value="Europe/Amsterdam">Europe/Amsterdam</MenuItem>
                <MenuItem value="Europe/Brussels">Europe/Brussels</MenuItem>
                <MenuItem value="Europe/Zurich">Europe/Zurich</MenuItem>
                <MenuItem value="Europe/Stockholm">Europe/Stockholm</MenuItem>
                <MenuItem value="Europe/Moscow">Europe/Moscow</MenuItem>
                <MenuItem disabled>───── Asia ─────</MenuItem>
                <MenuItem value="Asia/Dubai">Asia/Dubai</MenuItem>
                <MenuItem value="Asia/Kolkata">Asia/Kolkata</MenuItem>
                <MenuItem value="Asia/Shanghai">Asia/Shanghai</MenuItem>
                <MenuItem value="Asia/Hong_Kong">Asia/Hong_Kong</MenuItem>
                <MenuItem value="Asia/Tokyo">Asia/Tokyo</MenuItem>
                <MenuItem value="Asia/Seoul">Asia/Seoul</MenuItem>
                <MenuItem value="Asia/Singapore">Asia/Singapore</MenuItem>
                <MenuItem value="Asia/Bangkok">Asia/Bangkok</MenuItem>
                <MenuItem disabled>───── Pacific ─────</MenuItem>
                <MenuItem value="Australia/Sydney">Australia/Sydney</MenuItem>
                <MenuItem value="Australia/Melbourne">Australia/Melbourne</MenuItem>
                <MenuItem value="Pacific/Auckland">Pacific/Auckland</MenuItem>
                <MenuItem disabled>───── Africa ─────</MenuItem>
                <MenuItem value="Africa/Cairo">Africa/Cairo</MenuItem>
                <MenuItem value="Africa/Johannesburg">Africa/Johannesburg</MenuItem>
              </Select>
            </FormControl>
          </Box>
        </AccordionDetails>
      </Accordion>

      <ImageCatalogPicker
        open={bootCatalogOpen}
        onClose={() => setBootCatalogOpen(false)}
        onSelect={handleBootCatalogSelect}
      />
    </Box>
  );
}
