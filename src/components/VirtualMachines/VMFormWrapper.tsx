/**
 * VMFormWrapper - Wrapper for VMFormFull to work with CreateResourceDialog
 */

import React from 'react';
import { vmMemoryError } from '../../utils/vmMemory';
import VMFormFull from './VMFormFull';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KubeResourceBuilder = Record<string, any>;

/** CreateResourceDialog `validate` for VMs: name and namespace set, memory settings savable. */
export function validateVM(r: KubeResourceBuilder): boolean | string {
  if (!r?.metadata?.name || !r?.metadata?.namespace) return false;
  return vmMemoryError(r?.spec?.template?.spec?.domain) ?? true;
}

interface VMFormWrapperProps {
  resource: KubeResourceBuilder;
  onChange: (resource: KubeResourceBuilder) => void;
  editMode?: boolean;
  showErrors?: boolean;
}

export default function VMFormWrapper({
  resource,
  onChange,
  editMode,
  showErrors,
}: VMFormWrapperProps) {
  return (
    <VMFormFull
      resource={resource}
      onChange={onChange}
      editMode={editMode}
      showErrors={showErrors}
    />
  );
}
