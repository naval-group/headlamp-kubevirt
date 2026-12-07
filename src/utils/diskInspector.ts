import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { GUESTFS_LABEL } from '../components/VMDoctor/constants';

/**
 * Throws while a Disk Inspector VMI (VM Doctor) has the disks of this VM
 * attached, so the VM is not started/restarted next to it (two writers on the
 * same PVCs). If the check itself fails (e.g. no permission to list VMIs) it
 * does not block, as before.
 */
export async function assertNoDiskInspector(namespace: string, vmName: string): Promise<void> {
  const selector = encodeURIComponent(`app=${GUESTFS_LABEL},kubevirt.io/vm=${vmName}`);
  let items: Array<{ metadata?: { deletionTimestamp?: string } }> = [];
  try {
    const res = await ApiProxy.request(
      `/apis/kubevirt.io/v1/namespaces/${encodeURIComponent(
        namespace
      )}/virtualmachineinstances?labelSelector=${selector}`
    );
    items = res?.items || [];
  } catch {
    return;
  }
  if (items.some(v => !v.metadata?.deletionTimestamp)) {
    throw new Error(
      'A Disk Inspector is using the disks of this VM; delete it in VM Doctor > Disk Inspector first'
    );
  }
}
