import { Alert, Box, TextField } from '@mui/material';
import React from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KubeResourceBuilder = Record<string, any>;

/** A new, minimal template for "Create with YAML": a VM with a VM_NAME parameter. */
export function emptyTemplate(namespace: string): KubeResourceBuilder {
  return {
    apiVersion: 'template.kubevirt.io/v1alpha1',
    kind: 'VirtualMachineTemplate',
    metadata: { name: '', namespace },
    spec: {
      parameters: [{ name: 'VM_NAME', description: 'Name of the VM', required: true }],
      virtualMachine: {
        apiVersion: 'kubevirt.io/v1',
        kind: 'VirtualMachine',
        metadata: { name: '${VM_NAME}' },
        spec: {
          runStrategy: 'Always',
          template: {
            spec: {
              domain: {
                devices: { disks: [{ name: 'rootdisk', disk: { bus: 'virtio' } }] },
                memory: { guest: '1Gi' },
              },
              volumes: [
                {
                  name: 'rootdisk',
                  containerDisk: { image: 'quay.io/containerdisks/fedora:latest' },
                },
              ],
            },
          },
        },
      },
    },
  };
}

/** True when the template can be created; otherwise the reason. */
export function validateTemplate(r: KubeResourceBuilder): true | string {
  if (!r?.metadata?.name) return 'Enter a name';
  if (!r?.metadata?.namespace) return 'Enter a namespace';
  if (!r?.spec?.virtualMachine) return 'spec.virtualMachine is missing';
  return true;
}

/** Form tab of "Create with YAML": the name and namespace; the rest is edited as YAML. */
export default function TemplateYamlForm({
  resource,
  onChange,
  showErrors,
}: {
  resource: KubeResourceBuilder;
  onChange: (resource: KubeResourceBuilder) => void;
  showErrors?: boolean;
}) {
  const setMeta = (key: 'name' | 'namespace', value: string) =>
    onChange({ ...resource, metadata: { ...resource.metadata, [key]: value } });
  return (
    <Box display="flex" flexDirection="column" gap={2}>
      <TextField
        label="Name"
        required
        value={resource.metadata?.name || ''}
        onChange={e => setMeta('name', e.target.value)}
        error={showErrors && !resource.metadata?.name}
      />
      <TextField
        label="Namespace"
        required
        value={resource.metadata?.namespace || ''}
        onChange={e => setMeta('namespace', e.target.value)}
        error={showErrors && !resource.metadata?.namespace}
      />
      <Alert severity="info">
        Edit the VM, parameters and message in the Editor tab, or upload a template file. For a
        guided setup, use Create with Form.
      </Alert>
    </Box>
  );
}
