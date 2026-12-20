import { Icon } from '@iconify/react';
import {
  DateLabel,
  Link,
  SectionBox,
  SectionFilterHeader,
  Table,
} from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { Button, Chip, ListItemIcon, ListItemText, MenuItem } from '@mui/material';
import { useState } from 'react';
import useFilteredList from '../../hooks/useFilteredList';
import usePvcSizes, { pvcKey } from '../../hooks/usePvcSizes';
import useResourceActions from '../../hooks/useResourceActions';
import BulkDeleteToolbar from '../common/BulkDeleteToolbar';
import CreateResourceDialog from '../common/CreateResourceDialog';
import StandardRowActions from '../common/StandardRowActions';
import ExpandPvcDialog, { storageBytes } from '../VirtualMachines/ExpandPvcDialog';
import DataVolume from './DataVolume';
import ImportVolumeForm from './ImportVolumeForm';
import PvcSizeText from './PvcSizeText';

export default function DataVolumeList() {
  const { items: rawItems } = DataVolume.useList();
  const items = useFilteredList(rawItems);
  const pvcSizes = usePvcSizes((items || []).map(dv => dv.getNamespace()));
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  // DataVolume whose PVC is being expanded (row action)
  const [expandDv, setExpandDv] = useState<InstanceType<typeof DataVolume> | null>(null);
  const { setEditItem, setViewYamlItem, setDeleteItem, ActionDialogs } = useResourceActions<
    InstanceType<typeof DataVolume>
  >({
    apiVersion: 'cdi.kubevirt.io/v1beta1',
    kind: 'DataVolume',
  });

  // Empty DataVolume for import
  const emptyDataVolume = {
    apiVersion: 'cdi.kubevirt.io/v1beta1',
    kind: 'DataVolume',
    metadata: {
      name: '',
      namespace: 'default',
    },
    spec: {
      source: {
        http: {
          url: '',
        },
      },
      storage: {
        resources: {
          requests: {
            storage: '30Gi',
          },
        },
        accessModes: ['ReadWriteOnce'],
        volumeMode: 'Filesystem',
      },
      contentType: 'kubevirt',
    },
  };

  return (
    <>
      <SectionBox
        title={
          <SectionFilterHeader
            title="DataVolumes"
            titleSideActions={[
              <Button
                key="import"
                variant="contained"
                startIcon={<Icon icon="mdi:upload" />}
                onClick={() => setImportDialogOpen(true)}
              >
                Import Volume
              </Button>,
            ]}
          />
        }
      >
        <Table
          data={items ?? []}
          loading={items === null}
          enableRowActions
          enableRowSelection
          getRowId={(dv: InstanceType<typeof DataVolume>) =>
            dv.metadata?.uid ?? `${dv.getNamespace()}/${dv.getName()}`
          }
          renderRowSelectionToolbar={({ table }) => (
            <BulkDeleteToolbar table={table} kind="DataVolume" />
          )}
          renderRowActionMenuItems={({
            row,
            closeMenu,
          }: {
            row: { original: InstanceType<typeof DataVolume> };
            closeMenu: () => void;
          }) => [
            <StandardRowActions
              key="std"
              resource={row.original}
              closeMenu={closeMenu}
              onEdit={setEditItem}
              onViewYaml={setViewYamlItem}
              onDelete={setDeleteItem}
              extraItems={
                pvcSizes.has(pvcKey(row.original.getNamespace(), row.original.getName())) && (
                  <MenuItem
                    onClick={() => {
                      closeMenu();
                      setExpandDv(row.original);
                    }}
                  >
                    <ListItemIcon>
                      <Icon icon="mdi:resize" />
                    </ListItemIcon>
                    <ListItemText>Expand</ListItemText>
                  </MenuItem>
                )
              }
            />,
          ]}
          columns={[
            {
              id: 'name',
              header: 'Name',
              accessorFn: (dv: InstanceType<typeof DataVolume>) => dv.getName(),
              Cell: ({ row }: { row: { original: InstanceType<typeof DataVolume> } }) => (
                <Link
                  routeName="datavolume"
                  params={{
                    name: row.original.getName(),
                    namespace: row.original.getNamespace(),
                  }}
                >
                  {row.original.getName()}
                </Link>
              ),
            },
            {
              id: 'namespace',
              header: 'Namespace',
              accessorFn: (dv: InstanceType<typeof DataVolume>) => dv.getNamespace(),
            },
            {
              id: 'source',
              header: 'Source Type',
              accessorFn: (dv: InstanceType<typeof DataVolume>) => dv.getSourceType(),
            },
            {
              id: 'size',
              header: 'Size',
              // The PVC's size: a DataVolume keeps the size it was created with
              accessorFn: (dv: InstanceType<typeof DataVolume>) => {
                const pvc = pvcSizes.get(pvcKey(dv.getNamespace(), dv.getName()));
                const bytes = storageBytes(pvc?.capacity || pvc?.requested || dv.getSize());
                return isNaN(bytes) ? 0 : bytes;
              },
              Cell: ({ row }: { row: { original: InstanceType<typeof DataVolume> } }) => (
                <PvcSizeText
                  dvSize={row.original.getSize()}
                  pvc={pvcSizes.get(pvcKey(row.original.getNamespace(), row.original.getName()))}
                />
              ),
            },
            {
              id: 'storage-class',
              header: 'Storage Class',
              accessorFn: (dv: InstanceType<typeof DataVolume>) => dv.getStorageClass(),
            },
            {
              id: 'content-type',
              header: 'Content Type',
              accessorFn: (dv: InstanceType<typeof DataVolume>) => dv.getContentType(),
            },
            {
              id: 'status',
              header: 'Status',
              accessorFn: (dv: InstanceType<typeof DataVolume>) => dv.status?.phase || 'Unknown',
              Cell: ({ row }: { row: { original: InstanceType<typeof DataVolume> } }) => {
                const phase = row.original.status?.phase || 'Unknown';
                let color: 'success' | 'error' | 'warning' | 'info' | 'default' = 'default';

                switch (phase) {
                  case 'Succeeded':
                    color = 'success';
                    break;
                  case 'Failed':
                    color = 'error';
                    break;
                  case 'Paused':
                    color = 'warning';
                    break;
                  case 'Pending':
                  case 'ImportScheduled':
                  case 'ImportInProgress':
                  case 'CloneScheduled':
                  case 'CloneInProgress':
                  case 'SnapshotForSmartCloneInProgress':
                  case 'SmartClonePVCInProgress':
                  case 'CSICloneInProgress':
                  case 'CloneFromSnapshotSourceInProgress':
                  case 'Provisioning':
                  case 'WaitForFirstConsumer':
                    color = 'info';
                    break;
                  default:
                    color = 'default';
                }

                return <Chip label={phase} size="small" color={color} />;
              },
            },
            {
              id: 'age',
              header: 'Age',
              accessorFn: (dv: InstanceType<typeof DataVolume>) =>
                dv.metadata?.creationTimestamp || '',
              Cell: ({ row }: { row: { original: InstanceType<typeof DataVolume> } }) => {
                const ts = row.original.metadata?.creationTimestamp;
                return ts ? <DateLabel date={ts} /> : '-';
              },
            },
          ]}
        />
      </SectionBox>

      {ActionDialogs}

      {expandDv && (
        <ExpandPvcDialog
          open
          namespace={expandDv.getNamespace()}
          pvcName={expandDv.getName()}
          diskName={expandDv.getName()}
          onClose={() => setExpandDv(null)}
        />
      )}

      <CreateResourceDialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        title="Import Volume (DataVolume)"
        resourceClass={DataVolume}
        initialResource={emptyDataVolume}
        formComponent={ImportVolumeForm}
        validate={r =>
          !!(
            r?.metadata?.name &&
            r?.metadata?.namespace &&
            r?.spec?.storage?.resources?.requests?.storage
          )
        }
      />
    </>
  );
}
