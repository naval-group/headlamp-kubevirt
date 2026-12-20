import { KubeObject } from '@kinvolk/headlamp-plugin/lib/K8s/cluster';
import { DataVolumeSource, DataVolumeStorage } from '../../types';

export default class DataVolume extends KubeObject {
  static kind = 'DataVolume';
  static apiVersion = 'cdi.kubevirt.io/v1beta1';
  static apiName = 'datavolumes';
  static apiGroup = 'cdi.kubevirt.io';
  static isNamespaced = true;

  static get listRoute() {
    return 'datavolumes';
  }

  static get detailsRoute() {
    return 'datavolume';
  }

  get spec():
    | {
        source?: DataVolumeSource;
        storage?: DataVolumeStorage;
        contentType?: string;
        sourceRef?: { kind: string; name: string; namespace?: string };
        pvc?: {
          accessModes?: string[];
          resources?: { requests?: { storage?: string } };
          storageClassName?: string;
        };
      }
    | undefined {
    return this.jsonData?.spec;
  }

  get status():
    | {
        phase?: string;
        progress?: string;
        conditions?: Array<{ type: string; status: string; reason?: string; message?: string }>;
      }
    | undefined {
    return this.jsonData?.status;
  }

  // Get source type
  getSourceType(): string {
    if (this.spec?.source?.http) return 'HTTP';
    if (this.spec?.source?.registry) return 'Registry';
    if (this.spec?.source?.upload) return 'Upload';
    if (this.spec?.source?.blank) return 'Blank';
    if (this.spec?.source?.pvc) return 'Clone PVC';
    if (this.spec?.source?.snapshot) return 'Snapshot';
    return 'Unknown';
  }

  // Get storage size
  /**
   * Size requested when the DataVolume was created. CDI never changes it: a disk expanded later
   * keeps this value here, and its current size is its PVC's (same name and namespace).
   */
  getSize(): string {
    return (
      this.spec?.storage?.resources?.requests?.storage ||
      this.spec?.pvc?.resources?.requests?.storage ||
      '-'
    );
  }

  // Get storage class
  getStorageClass(): string {
    return this.spec?.storage?.storageClassName || this.spec?.pvc?.storageClassName || '-';
  }

  // Get content type
  getContentType(): string {
    return this.spec?.contentType || 'kubevirt';
  }
}
