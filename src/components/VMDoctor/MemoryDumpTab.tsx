import './command-tooltip.css';
import { Icon } from '@iconify/react';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useSnackbar } from 'notistack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { memoryDumpGates } from '../../utils/featureGates';
import { ForensicSettings, getForensicSettings } from '../../utils/pluginSettings';
import { isValidK8sName, safeError } from '../../utils/sanitize';
import { getDumpPhaseColor, getDumpPhaseIcon, getPVCPhaseColor } from '../../utils/statusColors';
import ConfirmDialog from '../common/ConfirmDialog';
import VirtualMachine from '../VirtualMachines/VirtualMachine';
import PodExecTerminal, { PodExecTerminalHandle } from './PodExecTerminal';

/** Minimal K8s PVC shape for API responses */
interface K8sPVC {
  metadata: {
    name: string;
    annotations?: Record<string, string>;
    creationTimestamp?: string;
  };
  spec: { resources?: { requests?: { storage?: string } } };
  status?: { phase?: string };
}

interface MemoryDumpTabProps {
  vmName: string;
  namespace: string;
  vmItem?: VirtualMachine | null;
  vmiData?: Record<string, unknown> | null;
  hasAgent?: boolean;
}

interface MemoryDumpRequest {
  claimName?: string;
  phase?: string;
  startTimestamp?: string;
  endTimestamp?: string;
  fileName?: string;
  message?: string;
}

interface DumpPVC {
  name: string;
  displayName?: string; // user-friendly label from PVC annotation
  size: string;
  created: string;
  phase: string; // Bound, Pending, etc.
  isActive: boolean; // matches current memoryDumpRequest
  activePhase?: string; // InProgress, Completed, Failed
  kernelRelease?: string; // guest kernel when the dump was taken (PVC annotation)
}

/**
 * What to do about the dump already associated with the VM before dumping to `newClaim`.
 * KubeVirt keeps one dump PVC per VM and refuses a dump to another PVC while one is associated.
 * - 'none': nothing associated, or the same PVC (KubeVirt dumps to it again)
 * - 'release': a finished dump is associated; remove the association first (the PVC is kept)
 * - 'busy': a dump or a removal is still running; wait
 */
export function previousDumpAction(
  req: { claimName?: string; phase?: string } | null | undefined,
  newClaim: string
): 'none' | 'release' | 'busy' {
  if (!req?.claimName || req.claimName === newClaim) return 'none';
  return req.phase === 'Completed' || req.phase === 'Failed' ? 'release' : 'busy';
}

/**
 * vol-qemu makes Volatility3 read KubeVirt's QEMU ELF dumps (plain `vol` cannot: it does not take
 * the page tables from QEMU's CPU notes). It is published on its own, not in the default toolbox
 * image, as one layer of ghcr.io/genesary/kernel-isf-oci:tools. The analysis pod downloads that
 * layer when the image has no vol-qemu, pinned to this digest so no other content can be installed.
 */
export const VOL_QEMU_LAYER =
  'sha256:f414cbc6722f50e1bf3ea3479138db8960e023c50292e2c14ac21211e808b380';
/** Where the analysis pod puts a downloaded vol-qemu (on the writable /tmp emptyDir). */
export const VOL_QEMU_DIR = '/tmp/bin';
/** Toolbox image recipe shown when vol-qemu is neither in the image nor downloadable. */
export const VOL_QEMU_DOCKERFILE = `FROM sk4la/volatility3:2.26
COPY --from=ghcr.io/genesary/kernel-isf-oci:tools /vol-qemu /usr/local/bin/vol-qemu`;

/**
 * Analysis container start script: use vol-qemu from the image, else download the pinned layer
 * (Python stdlib only), then idle. It logs one "vol-qemu: ..." line that the tab reads.
 */
export const VOL_QEMU_BOOTSTRAP = `if command -v vol-qemu >/dev/null 2>&1; then echo "vol-qemu: in image"; else python3 - <<'PY' || echo "vol-qemu: missing"
import hashlib, io, json, os, sys, tarfile, urllib.request as u
R, REPO = "https://ghcr.io", "genesary/kernel-isf-oci"
D = "${VOL_QEMU_LAYER}"
try:
    t = json.load(u.urlopen(f"{R}/token?scope=repository:{REPO}:pull", timeout=20))["token"]
    b = u.urlopen(u.Request(f"{R}/v2/{REPO}/blobs/{D}", headers={"Authorization": "Bearer " + t}), timeout=60).read()
    if "sha256:" + hashlib.sha256(b).hexdigest() != D:
        raise ValueError("digest mismatch")
    data = tarfile.open(fileobj=io.BytesIO(b)).extractfile("vol-qemu").read()
    os.makedirs("${VOL_QEMU_DIR}", exist_ok=True)
    with open("${VOL_QEMU_DIR}/vol-qemu", "wb") as f:
        f.write(data)
    os.chmod("${VOL_QEMU_DIR}/vol-qemu", 0o755)
    print("vol-qemu: downloaded " + D)
except Exception as e:
    print(f"vol-qemu: download failed: {e}")
    sys.exit(1)
PY
fi
exec sleep infinity`;

/**
 * Hugepage page size when the VM's guest memory is backed by hugepages, else ''.
 * KubeVirt then gives the launcher pod only its overhead (~300Mi) as normal memory. Dumping a
 * large hugepage guest (8Gi on KubeVirt 1.10) gets virt-launcher killed and the VM restarted;
 * memory headroom (limits.memory above memory.guest) avoids it.
 */
export function hugepagesPageSize(domain: unknown): string {
  const d = domain as { memory?: { hugepages?: { pageSize?: string } } } | undefined;
  return d?.memory?.hugepages?.pageSize || '';
}

/** vol-qemu state from the analysis container's log: null until the start script has reported. */
export function volQemuState(log: string): 'image' | 'downloaded' | 'missing' | null {
  if (/^vol-qemu: missing/m.test(log)) return 'missing';
  if (/^vol-qemu: downloaded/m.test(log)) return 'downloaded';
  if (/^vol-qemu: in image/m.test(log)) return 'image';
  return null;
}

/** PVC annotation holding the guest kernel at the time of the dump, used to pick the symbols. */
export const DUMP_KERNEL_ANNOTATION = 'headlamp-kubevirt/kernel-release';

/**
 * The kernel the guest runs now, from the guest agent. The VMI status copy
 * (status.guestOSInfo) is not refreshed after a guest reboots into another kernel.
 */
export async function fetchLiveKernel(
  namespace: string,
  vmName: string
): Promise<string | undefined> {
  try {
    const info = await ApiProxy.request(
      `/apis/subresources.kubevirt.io/v1/namespaces/${namespace}/virtualmachineinstances/${vmName}/guestosinfo`
    );
    return info?.os?.kernelRelease || undefined;
  } catch {
    return undefined;
  }
}

/** Kernel to load symbols for: the one recorded with the dump, else the guest's current one. */
export function analysisKernel(
  dump: { kernelRelease?: string } | undefined,
  liveKernel: string | undefined,
  statusKernel: string | undefined
): string | undefined {
  return dump?.kernelRelease || liveKernel || statusKernel || undefined;
}

/** Message when the symbols init container cannot pull its image, else ''. */
export function isfPullError(
  initStatuses: Array<{ name?: string; image?: string; state?: { waiting?: { reason?: string } } }>
): string {
  const s = initStatuses.find(
    c =>
      c?.name === 'isf-init' &&
      ['ErrImagePull', 'ImagePullBackOff', 'InvalidImageName'].includes(
        c?.state?.waiting?.reason || ''
      )
  );
  if (!s) return '';
  return (
    `No kernel symbols image ${s.image || ''} could be pulled. ` +
    'It may not exist for this kernel: build one, or change the ISF registry/repository in Settings.'
  );
}

/** The fields of a Kubernetes Event the dump tab reads. */
interface PvcEvent {
  type?: string;
  reason?: string;
  message?: string;
  lastTimestamp?: string;
  eventTime?: string;
}

function parseMemorySize(mem: string): number {
  const units: Record<string, number> = {
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    K: 1000,
    M: 1000 ** 2,
    G: 1000 ** 3,
    T: 1000 ** 4,
  };
  const match = mem.match(/^(\d+(?:\.\d+)?)\s*([A-Za-z]*)$/);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  const unit = match[2];
  return Math.ceil(value * (units[unit] || 1));
}

/**
 * The smallest dump PVC KubeVirt accepts: the VMI's memory request + 100Mi, plus CDI's filesystem
 * overhead for the storage class (KubeVirt's CalcExpectedSize and GetSizeIncludingFSOverhead),
 * rounded up to whole Gi.
 */
export function suggestPVCSize(memoryRequest: string, fsOverhead: number): string {
  const memBytes = parseMemorySize(memoryRequest);
  const overhead = 100 * 1024 * 1024;
  const total = Math.ceil((memBytes + overhead) * (1 + fsOverhead));
  const giB = Math.ceil(total / 1024 ** 3);
  return `${giB}Gi`;
}

/** CDI's filesystem overhead for a storage class ("0.25" = 25%); CDI's default is 0.055. */
export function fsOverheadFor(
  cdiOverhead: { global?: string; storageClass?: Record<string, string> } | null | undefined,
  storageClass: string
): number {
  // Not readable (users limited to a namespace): assume a large overhead rather than a dump
  // KubeVirt refuses
  if (!cdiOverhead) return 0.25;
  const v = parseFloat(cdiOverhead.storageClass?.[storageClass] ?? cdiOverhead.global ?? '0.055');
  return isNaN(v) ? 0.055 : v;
}

function CopyableCommand({ command, label }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        bgcolor: 'action.hover',
        borderRadius: 1,
        px: 1,
        py: 0.5,
      }}
    >
      {label && (
        <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
          {label}
        </Typography>
      )}
      <Typography
        variant="body2"
        component="code"
        sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}
      >
        {command}
      </Typography>
      <IconButton
        size="small"
        aria-label="Copy command"
        onClick={() => {
          navigator.clipboard?.writeText(command).catch(() => {});
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        sx={{ p: 0.25, ml: 0.5 }}
      >
        <Icon icon={copied ? 'mdi:check' : 'mdi:content-copy'} width={14} />
      </IconButton>
    </Box>
  );
}

interface ForensicCommand {
  label: string;
  command: string;
  description?: string;
}

function getForensicCommands(): Array<{ category: string; commands: ForensicCommand[] }> {
  const dump = '/dump/*.memory.dump';
  return [
    {
      category: 'Info',
      commands: [
        {
          label: 'Scan Dump',
          command: `vol-qemu -f ${dump} --info`,
          description: 'Identify the OS and kernel version from the memory dump',
        },
        {
          label: 'List Plugins',
          command: `vol-qemu -f ${dump} --list`,
          description: 'Show all available Volatility analysis plugins',
        },
        {
          label: 'Banners',
          command: `vol -f ${dump} banners.Banners`,
          description: 'Extract OS identification strings from the dump',
        },
        {
          label: 'VMCoreInfo',
          command: `vol-qemu -f ${dump} linux.vmcoreinfo.VMCoreInfo`,
          description: 'Kernel crash info — symbol table and debug data offsets',
        },
      ],
    },
    {
      category: 'Processes',
      commands: [
        {
          label: 'Process List',
          command: `vol-qemu -f ${dump} linux.pslist.PsList`,
          description: 'Flat list of all running processes at the time of the dump',
        },
        {
          label: 'Process Tree',
          command: `vol-qemu -f ${dump} linux.pstree.PsTree`,
          description: 'Hierarchical parent-child view of all processes',
        },
        {
          label: 'Process Aux',
          command: `vol-qemu -f ${dump} linux.psaux.PsAux`,
          description: 'Detailed process info with command-line arguments (like ps aux)',
        },
        {
          label: 'Bash History',
          command: `vol-qemu -f ${dump} linux.bash.Bash`,
          description: 'In-memory bash command history — may reveal commands not saved to disk',
        },
      ],
    },
    {
      category: 'Kernel',
      commands: [
        {
          label: 'Kernel Modules',
          command: `vol-qemu -f ${dump} linux.lsmod.Lsmod`,
          description: 'List loaded kernel modules — check for unexpected or rootkit modules',
        },
        {
          label: 'Kernel Log',
          command: `vol-qemu -f ${dump} linux.kmsg.Kmsg`,
          description: 'Kernel ring buffer messages (dmesg) captured in the dump',
        },
        {
          label: 'Syscall Check',
          command: `vol-qemu -f ${dump} linux.malware.check_syscall.Check_syscall`,
          description: 'Detect hooked system calls — a common rootkit technique',
        },
      ],
    },
    {
      category: 'Filesystem',
      commands: [
        {
          label: 'Open Files',
          command: `vol-qemu -f ${dump} linux.lsof.Lsof`,
          description: 'All files currently open by any process at dump time',
        },
        {
          label: 'Mount Info',
          command: `vol-qemu -f ${dump} linux.mountinfo.MountInfo`,
          description: 'Mounted filesystems and their options at dump time',
        },
      ],
    },
    {
      category: 'Network',
      commands: [
        {
          label: 'Socket Stats',
          command: `vol-qemu -f ${dump} linux.sockstat.Sockstat`,
          description: 'Active network connections and listening ports at dump time',
        },
      ],
    },
    {
      category: 'Security',
      commands: [
        {
          label: 'Malfind',
          command: `vol-qemu -f ${dump} linux.malware.malfind.Malfind`,
          description:
            'Detect suspicious memory regions: injected code, shellcode, or unpacked malware',
        },
        {
          label: 'Hidden Modules',
          command: `vol-qemu -f ${dump} linux.malware.hidden_modules.Hidden_modules`,
          description: 'Find kernel modules hidden from lsmod — a rootkit detection technique',
        },
        {
          label: 'Module Check',
          command: `vol-qemu -f ${dump} linux.malware.check_modules.Check_modules`,
          description: 'Verify kernel module integrity against known-good state',
        },
      ],
    },
    {
      category: 'Quick & Dirty',
      commands: [
        {
          label: 'Secrets Scan',
          command: `strings ${dump} | grep -i "password\\|secret\\|token" | less`,
          description: "Search raw memory for strings containing 'password', 'secret', or 'token'",
        },
        {
          label: 'Shell History',
          command: `strings ${dump} | grep "COMMAND\\|bash\\|ssh" | less`,
          description: 'Search raw memory for shell commands and SSH-related strings',
        },
        {
          label: 'List Dump Files',
          command: 'ls -lh /dump/',
          description: 'Show the memory dump files and their sizes',
        },
      ],
    },
  ];
}

function ForensicCommandChip({
  cmd,
  onExec,
}: {
  cmd: ForensicCommand;
  onExec: (command: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(cmd.command).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const chip = (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        bgcolor: 'action.hover',
        borderRadius: 1,
        px: 1,
        py: 0.5,
        cursor: 'pointer',
        transition: 'all 0.15s',
        border: '1px solid transparent',
        '&:hover': {
          bgcolor: 'action.selected',
          borderColor: 'divider',
        },
      }}
      onClick={() => onExec(cmd.command)}
    >
      <Icon icon="mdi:console-line" width={14} style={{ flexShrink: 0, opacity: 0.7 }} />
      <Typography
        variant="caption"
        sx={{ fontFamily: 'monospace', fontSize: '0.75rem', fontWeight: 500, flex: 1 }}
      >
        {cmd.label}
      </Typography>
      <IconButton
        size="small"
        onClick={handleCopy}
        sx={{ p: 0.25, flexShrink: 0 }}
        aria-label="Copy command"
      >
        <Icon icon={copied ? 'mdi:check' : 'mdi:content-copy'} width={12} />
      </IconButton>
    </Box>
  );

  if (cmd.description) {
    return (
      <Tooltip
        title={cmd.description}
        arrow
        placement="left"
        classes={{ tooltip: 'command-tooltip' }}
      >
        {chip}
      </Tooltip>
    );
  }
  return chip;
}

const ANALYSIS_POD_APP = 'volatility3-analysis';

/** Labels the plugin puts on a Volatility3 analysis pod for one VM / dump PVC. */
export function analysisPodLabels(vmName: string, pvcName: string): Record<string, string> {
  return {
    app: ANALYSIS_POD_APP,
    'kubevirt.io/vm': vmName,
    'kubevirt.io/memory-dump': pvcName,
  };
}

/**
 * True when `pod` is the plugin's analysis pod for this VM and dump PVC. Pod
 * names (vol3-<pvc>) are predictable, so an existing pod with that name is only
 * reused (or deleted) when its labels match.
 */
export function isOwnAnalysisPod(
  pod: { metadata?: { labels?: Record<string, string> } } | null | undefined,
  vmName: string,
  pvcName: string
): boolean {
  const labels = pod?.metadata?.labels || {};
  return Object.entries(analysisPodLabels(vmName, pvcName)).every(([k, v]) => labels[k] === v);
}

/**
 * Pod spec for the Volatility3 analysis pod. Hardened: no service account
 * token, no privilege escalation, all capabilities dropped, RuntimeDefault
 * seccomp. It runs as the qemu user (107): the dump file is written by
 * virt-launcher/libvirt as qemu and created with mode 0600, so uid 107 can read
 * it, while root without capabilities (no DAC_OVERRIDE) could not. HOME points
 * to a writable emptyDir for the volatility3 cache.
 */
export function buildAnalysisPod({
  podName,
  namespace,
  vmName,
  pvcName,
  forensic,
  kernelRelease,
}: {
  podName: string;
  namespace: string;
  vmName: string;
  pvcName: string;
  forensic: ForensicSettings;
  kernelRelease?: string;
}) {
  const containerSecurityContext = {
    allowPrivilegeEscalation: false,
    capabilities: { drop: ['ALL'] },
  };
  const initContainers: Array<{
    name: string;
    image: string;
    imagePullPolicy: string;
    command: string[];
    volumeMounts: Array<{ name: string; mountPath: string }>;
    securityContext: typeof containerSecurityContext;
  }> = [];
  const volumes: Array<{
    name: string;
    persistentVolumeClaim?: { claimName: string; readOnly?: boolean };
    emptyDir?: Record<string, never>;
  }> = [
    {
      name: 'memdump',
      persistentVolumeClaim: {
        claimName: pvcName,
        readOnly: true,
      },
    },
    {
      name: 'symbols',
      emptyDir: {},
    },
    {
      name: 'tmp',
      emptyDir: {},
    },
  ];
  const volumeMounts: Array<{ name: string; mountPath: string; readOnly?: boolean }> = [
    {
      name: 'memdump',
      mountPath: '/dump',
      readOnly: true,
    },
    {
      name: 'symbols',
      mountPath: '/usr/local/lib/python3.12/site-packages/volatility3/symbols/linux',
    },
    // Writable scratch / HOME (volatility3 cache) for the non-root user
    { name: 'tmp', mountPath: '/tmp' },
  ];

  if (kernelRelease) {
    // Kernel detected via guest agent — add ISF init container to copy pre-built symbols
    const isfImage = `${forensic.isfRegistry}/${forensic.isfRepo}:${kernelRelease}${forensic.isfSuffix}`;
    const isfPullPolicy = forensic.isfRegistry.startsWith('localhost') ? 'Never' : 'IfNotPresent';
    initContainers.push({
      name: 'isf-init',
      image: isfImage,
      imagePullPolicy: isfPullPolicy,
      command: ['sh', '-c', 'cp /symbols/linux/*.json /vol3-symbols/'],
      volumeMounts: [{ name: 'symbols', mountPath: '/vol3-symbols' }],
      securityContext: containerSecurityContext,
    });
  }

  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name: podName,
      namespace,
      labels: analysisPodLabels(vmName, pvcName),
    },
    spec: {
      automountServiceAccountToken: false,
      ...(initContainers.length > 0 ? { initContainers } : {}),
      containers: [
        {
          name: 'vol3',
          image: forensic.toolboxImage,
          imagePullPolicy: forensic.toolboxImage.startsWith('localhost') ? 'Never' : 'IfNotPresent',
          command: ['sh', '-c', VOL_QEMU_BOOTSTRAP],
          volumeMounts,
          securityContext: containerSecurityContext,
          env: [
            { name: 'HOME', value: '/tmp' },
            ...(kernelRelease ? [{ name: 'KERNEL_RELEASE', value: kernelRelease }] : []),
          ],
          resources: {
            requests: { cpu: '500m', memory: '4Gi' },
            limits: { cpu: '2', memory: '12Gi' },
          },
        },
      ],
      volumes,
      securityContext: {
        runAsNonRoot: true,
        runAsUser: 107,
        runAsGroup: 107,
        fsGroup: 107,
        seccompProfile: { type: 'RuntimeDefault' },
      },
      restartPolicy: 'Never',
    },
  };
}

/** True when an ApiProxy error is a 404 (resource gone). */
export function isNotFound(e: unknown): boolean {
  if ((e as { status?: number } | null)?.status === 404) return true;
  const msg = e instanceof Error ? e.message : String(e);
  return /\b404\b|not found/i.test(msg);
}

/**
 * Wait until GET `url` returns 404. Rejects if the resource still exists
 * after `timeoutMs`, so callers do not report a stuck deletion as success.
 */
export function waitForDeletion(url: string, timeoutMs = 120000, intervalMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearInterval(interval);
      clearTimeout(timeout);
      if (err) reject(err);
      else resolve();
    };
    const interval = setInterval(async () => {
      try {
        await ApiProxy.request(url);
        // Still exists — keep waiting
      } catch (e) {
        if (isNotFound(e)) finish();
        // Other errors (e.g. transient network): keep waiting until the timeout
      }
    }, intervalMs);
    const timeout = setTimeout(() => {
      const name = url.split('/').pop();
      finish(
        new Error(`timed out waiting for ${name} to be deleted (it may still be terminating)`)
      );
    }, timeoutMs);
  });
}

export default function MemoryDumpTab({
  vmName,
  namespace,
  vmItem,
  vmiData,
  hasAgent,
}: MemoryDumpTabProps) {
  const { enqueueSnackbar } = useSnackbar();
  const [storageClasses, setStorageClasses] = useState<string[]>([]);
  const [selectedSC, setSelectedSC] = useState('');
  const [pvcName, setPvcName] = useState(`${vmName}-memdump-${Date.now().toString(36)}`);
  const [dumpDisplayName, setDumpDisplayName] = useState('');
  const [dumpStatus, setDumpStatus] = useState<MemoryDumpRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [polling, setPolling] = useState(false);

  // Dump PVC list
  const [dumpPVCs, setDumpPVCs] = useState<DumpPVC[]>([]);
  const [selectedDump, setSelectedDump] = useState<string | null>(null);
  const [showNewDumpForm, setShowNewDumpForm] = useState(false);
  const [deletingPVC, setDeletingPVC] = useState<string | null>(null);
  const [deleteConfirmPVC, setDeleteConfirmPVC] = useState<string | null>(null);

  // Analysis pod state
  const [analysisPodName, setAnalysisPodName] = useState<string | null>(null);
  const [volQemu, setVolQemu] = useState<'image' | 'downloaded' | 'missing' | null>(null);
  const [analysisPodContainer, setAnalysisPodContainer] = useState<string>('vol3');
  const [analysisPodStatus, setAnalysisPodStatus] = useState<
    'none' | 'creating' | 'waiting' | 'running' | 'failed' | 'deleting'
  >('none');
  const [analysisPodDetail, setAnalysisPodDetail] = useState<string>('');
  const [showAnalysisTerminal, setShowAnalysisTerminal] = useState(false);
  const [showCmdRef, setShowCmdRef] = useState(false);
  const [showDeletePodConfirm, setShowDeletePodConfirm] = useState(false);
  const [terminalEverOpened, setTerminalEverOpened] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const initialSelectionDone = useRef(false);
  const [editingName, setEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState('');
  const terminalRef = useRef<PodExecTerminalHandle>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const deletionPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const deletionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [terminalStatus, setTerminalStatus] = useState<'disconnected' | 'connecting' | 'connected'>(
    'disconnected'
  );

  const dumpGates = memoryDumpGates();
  const hotplugEnabled = dumpGates.enabled;
  const vmiStatusObj = vmiData?.status as
    | { phase?: string; guestOSInfo?: { kernelRelease?: string } }
    | undefined;
  const vmiPhase = vmiStatusObj?.phase;
  const isRunning = vmiPhase === 'Running';

  const statusKernel = vmiStatusObj?.guestOSInfo?.kernelRelease;
  const [liveKernel, setLiveKernel] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!isRunning || !hasAgent) {
      setLiveKernel(undefined);
      return;
    }
    let cancelled = false;
    fetchLiveKernel(namespace, vmName).then(k => {
      if (!cancelled) setLiveKernel(k);
    });
    return () => {
      cancelled = true;
    };
  }, [isRunning, hasAgent, namespace, vmName, statusKernel]);
  const kernelRelease = liveKernel || statusKernel;
  const hasKernelInfo = hasAgent && !!kernelRelease;

  const vmMemory =
    vmItem?.jsonData?.spec?.template?.spec?.domain?.memory?.guest ||
    vmItem?.jsonData?.spec?.template?.spec?.domain?.resources?.requests?.memory ||
    '0';
  // KubeVirt sizes the dump from the running VMI's memory request
  const memoryRequest =
    (vmiData?.spec as { domain?: { resources?: { requests?: { memory?: string } } } } | undefined)
      ?.domain?.resources?.requests?.memory ||
    vmItem?.jsonData?.spec?.template?.spec?.domain?.resources?.requests?.memory ||
    vmMemory;
  // Prefer the running VMI: it is what will be dumped
  const hugepages = hugepagesPageSize(
    (vmiData?.spec as { domain?: unknown } | undefined)?.domain ||
      vmItem?.jsonData?.spec?.template?.spec?.domain
  );
  const [hugepagesAccepted, setHugepagesAccepted] = useState(false);
  const [cdiOverhead, setCdiOverhead] = useState<
    { global?: string; storageClass?: Record<string, string> } | null | undefined
  >(undefined);
  useEffect(() => {
    ApiProxy.request('/apis/cdi.kubevirt.io/v1beta1/cdiconfigs/config')
      .then((c: { status?: { filesystemOverhead?: { global?: string } } }) =>
        setCdiOverhead(c?.status?.filesystemOverhead || {})
      )
      .catch(() => setCdiOverhead(null));
  }, []);

  const fsOverhead = fsOverheadFor(cdiOverhead, selectedSC);
  const suggestedSize = suggestPVCSize(memoryRequest, fsOverhead);
  // A larger size can be typed, e.g. for storage classes with a minimum volume size
  const [customSize, setCustomSize] = useState('');
  const dumpSize = customSize.trim() || suggestedSize;
  const dumpSizeError = !/^\d+(\.\d+)?(Ki|Mi|Gi|Ti)$/.test(dumpSize)
    ? 'Use a size like 16Gi or 100Gi'
    : parseMemorySize(dumpSize) < parseMemorySize(suggestedSize)
    ? `At least ${suggestedSize} (memory + 100Mi + ${Math.round(
        fsOverhead * 100
      )}% filesystem overhead of the storage class)`
    : '';

  // Fetch storage classes
  useEffect(() => {
    ApiProxy.request('/apis/storage.k8s.io/v1/storageclasses')
      .then(
        (res: {
          items?: Array<{ metadata: { name: string; annotations?: Record<string, string> } }>;
        }) => {
          const items = res?.items || [];
          const classes = items.map(sc => sc.metadata.name);
          setStorageClasses(classes);
          // The cluster's default class first (the first in the list may be one that cannot
          // create a volume this small), then a "virtualization" class
          const defaultSC = items.find(
            sc =>
              sc.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true'
          )?.metadata.name;
          const virtSC = classes.find((c: string) => c.includes('virtualization'));
          setSelectedSC(defaultSC || virtSC || classes[0] || '');
        }
      )
      .catch(() => setStorageClasses([]));
  }, []);

  // Why the selected dump's volume is still Pending (e.g. the storage backend refuses it):
  // the latest warning event of the PVC, shown instead of an endless progress bar
  const [pvcProblem, setPvcProblem] = useState('');
  const pendingPvc =
    dumpPVCs.find(d => d.name === selectedDump && d.phase === 'Pending')?.name || '';
  useEffect(() => {
    setPvcProblem('');
    if (!pendingPvc) return;
    let cancelled = false;
    const check = () => {
      const sel = encodeURIComponent(
        `involvedObject.kind=PersistentVolumeClaim,involvedObject.name=${pendingPvc}`
      );
      ApiProxy.request(`/api/v1/namespaces/${namespace}/events?fieldSelector=${sel}`)
        .then((res: { items?: PvcEvent[] }) => {
          if (cancelled) return;
          const warnings = (res?.items || [])
            .filter(e => e.type === 'Warning')
            .sort((a, b) =>
              String(a.lastTimestamp || a.eventTime || '').localeCompare(
                String(b.lastTimestamp || b.eventTime || '')
              )
            );
          const last = warnings[warnings.length - 1];
          setPvcProblem(last ? `${last.reason}: ${last.message}` : '');
        })
        .catch(() => {});
    };
    check();
    const id = setInterval(check, 15000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [pendingPvc, namespace]);

  // Latest dump status for fetchDumpPVCs. A ref (not a dependency) so that a new
  // status object does not recreate fetchDumpPVCs and re-run the load effect,
  // which used to re-fetch VM + PVCs in a tight loop.
  const dumpStatusRef = useRef<MemoryDumpRequest | null>(null);
  dumpStatusRef.current = dumpStatus;

  // Fetch dump PVCs in namespace matching vmName-memdump-*
  const fetchDumpPVCs = useCallback(
    async (currentDumpStatus?: MemoryDumpRequest | null) => {
      try {
        const res = await ApiProxy.request(
          `/api/v1/namespaces/${namespace}/persistentvolumeclaims`
        );
        const items: K8sPVC[] = res?.items || [];
        const prefix = `${vmName}-memdump-`;
        const dumps: DumpPVC[] = items
          .filter(pvc => pvc.metadata.name.startsWith(prefix))
          .map(pvc => {
            const name = pvc.metadata.name;
            const req = currentDumpStatus !== undefined ? currentDumpStatus : dumpStatusRef.current;
            const isActive = req?.claimName === name;
            return {
              name,
              displayName: pvc.metadata.annotations?.['kubevirt.io/dump-name'] || undefined,
              size: pvc.spec.resources?.requests?.storage || '?',
              created: pvc.metadata.creationTimestamp || '',
              phase: pvc.status?.phase || 'Unknown',
              isActive,
              activePhase: isActive ? req?.phase : undefined,
              kernelRelease: pvc.metadata.annotations?.[DUMP_KERNEL_ANNOTATION] || undefined,
            };
          })
          .sort(
            (a: DumpPVC, b: DumpPVC) =>
              new Date(b.created).getTime() - new Date(a.created).getTime()
          );
        setDumpPVCs(dumps);
        return dumps;
      } catch {
        return [];
      }
    },
    [vmName, namespace]
  );

  // Poll VM status for memoryDumpRequest
  const fetchDumpStatus = useCallback(async () => {
    try {
      const vm = await ApiProxy.request(
        `/apis/kubevirt.io/v1/namespaces/${namespace}/virtualmachines/${vmName}`
      );
      const req = vm?.status?.memoryDumpRequest || null;
      setDumpStatus(req);
      return req;
    } catch {
      return null;
    }
  }, [vmName, namespace]);

  useEffect(() => {
    (async () => {
      const req = await fetchDumpStatus();
      const pvcs = await fetchDumpPVCs(req);
      // A dump already running (e.g. dialog reopened): follow it with the 3 s poll
      if (req?.phase === 'InProgress') setPolling(true);
      // Auto-select on first load only
      if (!initialSelectionDone.current) {
        initialSelectionDone.current = true;
        if (req?.claimName) {
          setSelectedDump(req.claimName);
        } else if (pvcs.length > 0) {
          setSelectedDump(pvcs[0].name);
        }
      }
    })();
  }, [fetchDumpStatus, fetchDumpPVCs]);

  // Poll while in progress
  useEffect(() => {
    if (!polling) return;
    const interval = setInterval(async () => {
      const req = await fetchDumpStatus();
      if (req?.phase === 'Completed' || req?.phase === 'Failed' || !req) {
        setPolling(false);
        setLoading(false);
        await fetchDumpPVCs(req);
        if (req?.phase === 'Completed') {
          enqueueSnackbar('Memory dump completed', { variant: 'success' });
          setSelectedDump(req.claimName || null);
        } else if (req?.phase === 'Failed') {
          enqueueSnackbar(`Memory dump failed: ${req?.message || 'unknown error'}`, {
            variant: 'error',
          });
        }
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [polling, fetchDumpStatus, fetchDumpPVCs, enqueueSnackbar]);

  // Check if analysis pod exists for selected dump — detect actual container name for reconnect
  useEffect(() => {
    if (!selectedDump) {
      setAnalysisPodName(null);
      setAnalysisPodStatus('none');
      setShowAnalysisTerminal(false);
      return;
    }
    const podName = `vol3-${selectedDump}`;
    ApiProxy.request(`/api/v1/namespaces/${namespace}/pods/${podName}`)
      .then(
        (pod: {
          metadata?: { labels?: Record<string, string> };
          status?: { phase?: string };
          spec?: { containers?: Array<{ name: string }> };
        }) => {
          // A pod with this name that the plugin did not create for this
          // VM/dump is not attached to (exec) — treat it as no analysis pod.
          if (!isOwnAnalysisPod(pod, vmName, selectedDump)) {
            setAnalysisPodName(null);
            setAnalysisPodStatus('none');
            setShowAnalysisTerminal(false);
            return;
          }
          const phase = pod?.status?.phase;
          const containers = pod?.spec?.containers || [];
          const mainContainer = containers[0]?.name || 'vol3';
          setAnalysisPodName(podName);
          setAnalysisPodContainer(mainContainer);
          if (phase === 'Running') {
            setAnalysisPodStatus('running');
            setShowAnalysisTerminal(true);
          } else if (phase === 'Pending') {
            setAnalysisPodStatus('waiting');
            pollAnalysisPod(podName);
          } else if (phase === 'Succeeded' || phase === 'Failed') {
            setAnalysisPodStatus('failed');
          }
        }
      )
      .catch(() => {
        setAnalysisPodName(null);
        setAnalysisPodContainer('vol3');
        setAnalysisPodStatus('none');
        setShowAnalysisTerminal(false);
      });
  }, [selectedDump, namespace, vmName]);

  // Poll analysis pod until running
  const pollAnalysisPod = useCallback(
    (name: string) => {
      setAnalysisPodStatus('waiting');
      setAnalysisPodDetail('');
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      const interval = setInterval(async () => {
        try {
          const pod = await ApiProxy.request(`/api/v1/namespaces/${namespace}/pods/${name}`);
          const phase = pod?.status?.phase;

          const initStatuses = pod?.status?.initContainerStatuses || [];
          const containerStatuses = pod?.status?.containerStatuses || [];
          const allStatuses = [...initStatuses, ...containerStatuses];
          type ContainerStatus = {
            state?: {
              waiting?: { reason?: string };
              terminated?: { exitCode?: number; reason?: string };
            };
          };
          const waitingReason = (allStatuses as ContainerStatus[]).find(
            (s: ContainerStatus) => s?.state?.waiting
          )?.state?.waiting?.reason;
          const readyInit = (initStatuses as ContainerStatus[]).filter(
            (s: ContainerStatus) => s?.state?.terminated?.exitCode === 0
          ).length;
          const totalInit = initStatuses.length;

          let detail = '';
          if (phase === 'Pending' && totalInit > 0 && readyInit < totalInit) {
            detail = `Init:${readyInit}/${totalInit}`;
            if (waitingReason) detail += ` (${waitingReason})`;
          } else if (waitingReason) {
            detail = waitingReason;
          } else if (phase === 'Pending') {
            detail = 'Pending';
          }
          setAnalysisPodDetail(detail);

          const pullError = isfPullError(initStatuses);
          if (pullError) {
            clearInterval(interval);
            pollIntervalRef.current = null;
            setAnalysisPodStatus('failed');
            setAnalysisPodDetail(pullError);
            enqueueSnackbar(pullError, { variant: 'error' });
            return;
          }

          if (phase === 'Running') {
            clearInterval(interval);
            pollIntervalRef.current = null;
            setAnalysisPodStatus('running');
            setAnalysisPodDetail('');
            setShowAnalysisTerminal(true);
            enqueueSnackbar('Volatility3 analysis pod is ready', { variant: 'success' });
          } else if (phase === 'Failed' || phase === 'Succeeded') {
            clearInterval(interval);
            pollIntervalRef.current = null;
            setAnalysisPodStatus('failed');
            const reason =
              containerStatuses?.[0]?.state?.waiting?.reason ||
              containerStatuses?.[0]?.state?.terminated?.reason ||
              phase;
            setAnalysisPodDetail(reason);
            enqueueSnackbar(`Analysis pod failed: ${reason}`, { variant: 'error' });
          }
        } catch {
          clearInterval(interval);
          pollIntervalRef.current = null;
          setAnalysisPodStatus('failed');
          setAnalysisPodDetail('Pod not found');
        }
      }, 2000);
      pollIntervalRef.current = interval;
      // Timeout after 5 minutes
      setTimeout(() => {
        if (pollIntervalRef.current === interval) {
          clearInterval(interval);
          pollIntervalRef.current = null;
          setAnalysisPodStatus(prev => {
            if (prev === 'waiting') {
              setAnalysisPodDetail('Timed out waiting for pod');
              return 'failed';
            }
            return prev;
          });
        }
      }, 300000);
    },
    [namespace, enqueueSnackbar]
  );

  // Cleanup poll on unmount
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, []);

  const triggerDump = async () => {
    if (!pvcName.trim()) {
      enqueueSnackbar('PVC name is required', { variant: 'warning' });
      return;
    }
    if (dumpSizeError) {
      enqueueSnackbar(`PVC size: ${dumpSizeError}`, { variant: 'warning' });
      return;
    }
    if (!isValidK8sName(pvcName.trim())) {
      enqueueSnackbar('PVC name must be lowercase alphanumeric with hyphens/dots only', {
        variant: 'warning',
      });
      return;
    }

    setLoading(true);

    // Release the previous dump's association first: KubeVirt allows one dump PVC per VM
    const vmPath = `/apis/kubevirt.io/v1/namespaces/${namespace}/virtualmachines/${vmName}`;
    try {
      const vm = await ApiProxy.request(vmPath);
      const prev = vm?.status?.memoryDumpRequest as MemoryDumpRequest | undefined;
      const action = previousDumpAction(prev, pvcName);
      if (action === 'busy') {
        enqueueSnackbar(
          `The dump to ${prev?.claimName} is still ${
            prev?.phase || 'running'
          }; wait for it to finish.`,
          { variant: 'warning' }
        );
        setLoading(false);
        return;
      }
      if (action === 'release') {
        await ApiProxy.request(
          `/apis/subresources.kubevirt.io/v1/namespaces/${namespace}/virtualmachines/${vmName}/removememorydump`,
          { method: 'PUT', isJSON: false }
        );
        // Wait until KubeVirt has dropped the association (the old PVC and its dump stay)
        const deadline = Date.now() + 120000;
        for (;;) {
          const cur = await ApiProxy.request(vmPath);
          if (!cur?.status?.memoryDumpRequest) break;
          if (Date.now() > deadline) {
            throw new Error(
              `the previous dump ${prev?.claimName} is still associated after 2 minutes`
            );
          }
          await new Promise(r => setTimeout(r, 2000));
        }
        setDumpStatus(null);
      }
    } catch (e: unknown) {
      enqueueSnackbar(`Could not release the previous dump: ${safeError(e, 'releasePrevDump')}`, {
        variant: 'error',
      });
      setLoading(false);
      return;
    }

    // Only a PVC created here is removed again if the dump request fails;
    // an existing PVC (409) is left alone.
    let createdPVC = false;
    // Record the kernel the guest runs now, so the analysis loads matching symbols later
    const dumpKernel = (hasAgent && (await fetchLiveKernel(namespace, vmName))) || kernelRelease;
    try {
      const pvc = {
        apiVersion: 'v1',
        kind: 'PersistentVolumeClaim',
        metadata: {
          name: pvcName,
          namespace,
          ...(dumpKernel ? { annotations: { [DUMP_KERNEL_ANNOTATION]: dumpKernel } } : {}),
        },
        spec: {
          accessModes: ['ReadWriteOnce'],
          volumeMode: 'Filesystem',
          resources: { requests: { storage: dumpSize } },
          ...(selectedSC ? { storageClassName: selectedSC } : {}),
        },
      };

      await ApiProxy.request(`/api/v1/namespaces/${namespace}/persistentvolumeclaims`, {
        method: 'POST',
        body: JSON.stringify(pvc),
        headers: { 'Content-Type': 'application/json' },
      });
      createdPVC = true;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.includes('409') && !msg.includes('already exists')) {
        enqueueSnackbar(`Failed to create PVC: ${safeError(e, 'createPVC')}`, { variant: 'error' });
        setLoading(false);
        return;
      }
    }

    try {
      await ApiProxy.request(
        `/apis/subresources.kubevirt.io/v1/namespaces/${namespace}/virtualmachines/${vmName}/memorydump`,
        {
          method: 'PUT',
          body: JSON.stringify({
            apiVersion: 'subresources.kubevirt.io/v1',
            kind: 'VirtualMachineMemoryDump',
            claimName: pvcName,
          }),
          headers: { 'Content-Type': 'application/json' },
          isJSON: false,
        }
      );
      enqueueSnackbar('Memory dump initiated', { variant: 'info' });
      // Save display name as annotation on the PVC
      if (dumpDisplayName.trim()) {
        ApiProxy.request(`/api/v1/namespaces/${namespace}/persistentvolumeclaims/${pvcName}`, {
          method: 'PATCH',
          body: JSON.stringify({
            metadata: {
              annotations: { 'kubevirt.io/dump-name': dumpDisplayName.trim() },
            },
          }),
          headers: { 'Content-Type': 'application/merge-patch+json' },
        }).catch(() => {}); // best-effort
      }
      setPolling(true);
      setShowNewDumpForm(false);
      setSelectedDump(pvcName);
    } catch (e: unknown) {
      let cleanup = '';
      if (createdPVC) {
        try {
          await ApiProxy.request(
            `/api/v1/namespaces/${namespace}/persistentvolumeclaims/${pvcName}`,
            {
              method: 'DELETE',
              isJSON: false,
            }
          );
          cleanup = ` The PVC ${pvcName} was removed.`;
        } catch (delErr: unknown) {
          cleanup = isNotFound(delErr)
            ? ''
            : ` The PVC ${pvcName} could not be removed (${safeError(
                delErr,
                'deleteDumpPVC'
              )}); delete it manually.`;
        }
      }
      enqueueSnackbar(`Failed to trigger memory dump: ${safeError(e, 'triggerDump')}.${cleanup}`, {
        variant: 'error',
      });
      setLoading(false);
    }
  };

  const removeDump = async (): Promise<boolean> => {
    try {
      await ApiProxy.request(
        `/apis/subresources.kubevirt.io/v1/namespaces/${namespace}/virtualmachines/${vmName}/removememorydump`,
        { method: 'PUT', isJSON: false }
      );
      enqueueSnackbar('Memory dump association removed', { variant: 'success' });
      setDumpStatus(null);
      await fetchDumpPVCs(null);
      return true;
    } catch (e: unknown) {
      enqueueSnackbar(`Failed to remove dump association: ${safeError(e, 'removeDumpAssoc')}`, {
        variant: 'error',
      });
      return false;
    }
  };

  const saveDumpName = async (pvc: string, name: string) => {
    try {
      await ApiProxy.request(`/api/v1/namespaces/${namespace}/persistentvolumeclaims/${pvc}`, {
        method: 'PATCH',
        body: JSON.stringify({
          metadata: {
            annotations: { 'kubevirt.io/dump-name': name || null },
          },
        }),
        headers: { 'Content-Type': 'application/merge-patch+json' },
      });
      await fetchDumpPVCs();
      setEditingName(false);
    } catch (e) {
      enqueueSnackbar(`Failed to rename: ${safeError(e, 'renameDump')}`, { variant: 'error' });
    }
  };

  const deletePVC = async (pvcToDelete: string) => {
    setDeletingPVC(pvcToDelete);
    enqueueSnackbar(`Deleting ${pvcToDelete}...`, { variant: 'info' });
    try {
      // 1. Detach it from the VM first if it is the active dump; otherwise the
      //    PVC stays in use (pvc-protection) and its deletion never completes.
      if (dumpStatusRef.current?.claimName === pvcToDelete) {
        if (!(await removeDump())) return;
      }

      // 2. Delete the analysis pod for this PVC and wait for it to be gone
      const podName = `vol3-${pvcToDelete}`;
      const podUrl = `/api/v1/namespaces/${namespace}/pods/${podName}`;
      let pod = null;
      try {
        pod = await ApiProxy.request(podUrl);
      } catch (e: unknown) {
        if (!isNotFound(e)) throw e;
      }
      // Never delete a pod with this name that the plugin did not create
      if (pod && isOwnAnalysisPod(pod, vmName, pvcToDelete)) {
        try {
          await ApiProxy.request(podUrl, { method: 'DELETE', isJSON: false });
          await waitForDeletion(podUrl);
        } catch (e: unknown) {
          if (!isNotFound(e)) throw e;
        }
      }

      // 3. Delete the PVC and wait for it to be gone
      const pvcUrl = `/api/v1/namespaces/${namespace}/persistentvolumeclaims/${pvcToDelete}`;
      await ApiProxy.request(pvcUrl, { method: 'DELETE', isJSON: false });
      await waitForDeletion(pvcUrl);

      enqueueSnackbar(`Deleted ${pvcToDelete}`, { variant: 'success' });

      if (selectedDump === pvcToDelete) {
        setSelectedDump(null);
        setAnalysisPodName(null);
        setAnalysisPodStatus('none');
        setShowAnalysisTerminal(false);
      }
    } catch (e: unknown) {
      enqueueSnackbar(`Failed to delete ${pvcToDelete}: ${safeError(e, 'deletePVC')}`, {
        variant: 'error',
      });
    } finally {
      await fetchDumpPVCs();
      setDeletingPVC(null);
    }
  };

  const launchAnalysisPod = async () => {
    if (!selectedDump) return;

    const podName = `vol3-${selectedDump}`;
    setAnalysisPodStatus('creating');
    const dump = dumpPVCs.find(d => d.name === selectedDump);
    const live =
      !dump?.kernelRelease && hasAgent ? await fetchLiveKernel(namespace, vmName) : undefined;
    const kernel = analysisKernel(dump, live, hasAgent ? kernelRelease : undefined);

    const pod = buildAnalysisPod({
      podName,
      namespace,
      vmName,
      pvcName: selectedDump,
      forensic: getForensicSettings(),
      kernelRelease: kernel,
    });

    try {
      await ApiProxy.request(`/api/v1/namespaces/${namespace}/pods`, {
        method: 'POST',
        body: JSON.stringify(pod),
        headers: { 'Content-Type': 'application/json' },
      });

      setAnalysisPodName(podName);
      setAnalysisPodContainer('vol3');
      enqueueSnackbar('Analysis pod created, waiting for it to start...', { variant: 'info' });
      pollAnalysisPod(podName);
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : String(e);
      if (errMsg.includes('409') || errMsg.includes('already exists')) {
        // Reuse the existing pod only if it is ours for this VM and dump
        let existing: {
          metadata?: { labels?: Record<string, string> };
          spec?: { containers?: Array<{ name: string }> };
        } | null = null;
        try {
          existing = await ApiProxy.request(`/api/v1/namespaces/${namespace}/pods/${podName}`);
        } catch {
          existing = null;
        }
        if (!isOwnAnalysisPod(existing, vmName, selectedDump)) {
          enqueueSnackbar(
            `A pod named ${podName} already exists but is not the analysis pod for this VM and dump; not using it. Delete or rename it and try again.`,
            { variant: 'error' }
          );
          setAnalysisPodStatus('failed');
          setAnalysisPodDetail('Name conflict with another pod');
          return;
        }
        setAnalysisPodName(podName);
        setAnalysisPodContainer(existing?.spec?.containers?.[0]?.name || 'vol3');
        pollAnalysisPod(podName);
      } else {
        enqueueSnackbar(`Failed to create analysis pod: ${safeError(e, 'createAnalysisPod')}`, {
          variant: 'error',
        });
        setAnalysisPodStatus('failed');
      }
    }
  };

  const deleteAnalysisPod = async () => {
    if (!analysisPodName) return;
    const podToDelete = analysisPodName;
    setAnalysisPodStatus('deleting');
    setShowAnalysisTerminal(false);
    setTerminalEverOpened(false);
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    try {
      await ApiProxy.request(`/api/v1/namespaces/${namespace}/pods/${podToDelete}`, {
        method: 'DELETE',
        isJSON: false,
      });
      enqueueSnackbar('Deleting analysis pod...', { variant: 'info' });

      // Clear any previous deletion poll
      if (deletionPollRef.current) clearInterval(deletionPollRef.current);
      if (deletionTimeoutRef.current) clearTimeout(deletionTimeoutRef.current);

      // Poll until pod is actually gone
      deletionPollRef.current = setInterval(async () => {
        try {
          const pod = await ApiProxy.request(`/api/v1/namespaces/${namespace}/pods/${podToDelete}`);
          const phase = pod?.status?.phase;
          if (phase === 'Terminating' || pod?.metadata?.deletionTimestamp) {
            // Still terminating — keep waiting
            return;
          }
        } catch {
          // 404 — pod is gone
          if (deletionPollRef.current) clearInterval(deletionPollRef.current);
          deletionPollRef.current = null;
          if (deletionTimeoutRef.current) clearTimeout(deletionTimeoutRef.current);
          deletionTimeoutRef.current = null;
          enqueueSnackbar('Analysis pod deleted', { variant: 'success' });
          setAnalysisPodName(null);
          setAnalysisPodStatus('none');
        }
      }, 2000);

      // Timeout after 2 minutes
      deletionTimeoutRef.current = setTimeout(() => {
        if (deletionPollRef.current) clearInterval(deletionPollRef.current);
        deletionPollRef.current = null;
        deletionTimeoutRef.current = null;
        setAnalysisPodStatus(prev => {
          if (prev === 'deleting') {
            setAnalysisPodName(null);
            enqueueSnackbar('Pod deletion timed out — it may still be terminating', {
              variant: 'warning',
            });
            return 'none';
          }
          return prev;
        });
      }, 120000);
    } catch (e: unknown) {
      enqueueSnackbar(`Failed to delete analysis pod: ${safeError(e, 'deleteAnalysisPod')}`, {
        variant: 'error',
      });
      setAnalysisPodStatus('failed');
    }
  };

  // Cleanup deletion poll on unmount
  useEffect(() => {
    return () => {
      if (deletionPollRef.current) clearInterval(deletionPollRef.current);
      if (deletionTimeoutRef.current) clearTimeout(deletionTimeoutRef.current);
    };
  }, []);

  const isInProgress = dumpStatus?.phase === 'InProgress';
  const selectedDumpPVC = dumpPVCs.find(d => d.name === selectedDump);
  const selectedIsCompleted = selectedDumpPVC?.isActive
    ? selectedDumpPVC.activePhase === 'Completed'
    : selectedDumpPVC?.phase === 'Bound'; // non-active PVCs with data are Bound
  const showTerminal = analysisPodStatus === 'running' && showAnalysisTerminal && !!analysisPodName;

  // Read the analysis container's start-script line: is vol-qemu available?
  useEffect(() => {
    setVolQemu(null);
    if (analysisPodStatus !== 'running' || !analysisPodName) return;
    let cancelled = false;
    let tries = 0;
    const check = async () => {
      try {
        const resp: string | { text?: () => Promise<string> } = await ApiProxy.request(
          `/api/v1/namespaces/${namespace}/pods/${analysisPodName}/log?container=vol3&tailLines=20`,
          { isJSON: false }
        );
        const text =
          typeof resp === 'string' ? resp : resp?.text ? await resp.text() : String(resp);
        const state = volQemuState(text);
        if (cancelled) return;
        if (state) {
          setVolQemu(state);
          return;
        }
      } catch {
        // log not readable yet: try again
      }
      // The download can take up to ~80s (token + blob timeouts)
      if (!cancelled && ++tries < 40) timer = setTimeout(check, 3000);
    };
    let timer: ReturnType<typeof setTimeout> = setTimeout(check, 1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [analysisPodStatus, analysisPodName, namespace]);
  // Keep terminal mounted (display:none) once opened, so session survives tab switches
  const terminalMounted =
    terminalEverOpened && analysisPodStatus === 'running' && !!analysisPodName;
  useEffect(() => {
    if (showTerminal && !terminalEverOpened) setTerminalEverOpened(true);
  }, [showTerminal, terminalEverOpened]);

  // All hooks must run before this early return (hook order must not depend on
  // the feature gate, which can change when switching cluster).
  if (!hotplugEnabled) {
    return (
      <Alert severity="warning" icon={<Icon icon="mdi:memory" />}>
        Memory Dump requires the{' '}
        {dumpGates.gates.map((g, i) => (
          <React.Fragment key={g}>
            {i > 0 && ' or '}
            <strong>{g}</strong>
          </React.Fragment>
        ))}{' '}
        feature gate to be enabled in the KubeVirt configuration.
      </Alert>
    );
  }

  // ─── Sidebar: Dump PVC item ──────────────────────────────────────
  const renderDumpItem = (dump: DumpPVC) => {
    const isSelected = selectedDump === dump.name;
    const isDeleting = deletingPVC === dump.name;
    // Resolve effective status
    const effectivePhase =
      dump.isActive && dump.activePhase
        ? dump.activePhase
        : dump.phase === 'Bound'
        ? 'Completed'
        : dump.phase;
    const effectiveIcon =
      dump.isActive && dump.activePhase
        ? getDumpPhaseIcon(dump.activePhase)
        : dump.phase === 'Bound'
        ? 'mdi:check-circle'
        : dump.phase === 'Pending'
        ? 'mdi:clock-outline'
        : 'mdi:help-circle-outline';
    const effectiveColor =
      dump.isActive && dump.activePhase
        ? getDumpPhaseColor(dump.activePhase)
        : dump.phase === 'Bound'
        ? getDumpPhaseColor('Completed')
        : getPVCPhaseColor(dump.phase);

    return (
      <Box
        key={dump.name}
        onClick={() => !isDeleting && setSelectedDump(dump.name)}
        sx={{
          p: 0.75,
          borderRadius: 1,
          cursor: isDeleting ? 'default' : 'pointer',
          border: '1px solid',
          borderColor: isSelected ? 'primary.main' : 'divider',
          bgcolor: isSelected ? 'action.selected' : 'transparent',
          opacity: isDeleting ? 0.5 : 1,
          transition: 'all 0.15s',
          '&:hover': !isDeleting
            ? {
                bgcolor: isSelected ? 'action.selected' : 'action.hover',
                borderColor: isSelected ? 'primary.main' : 'text.secondary',
              }
            : undefined,
        }}
      >
        <Box display="flex" alignItems="center" gap={0.5}>
          <Tooltip title={effectivePhase} arrow placement="left">
            <Box sx={{ display: 'flex', flexShrink: 0 }}>
              <Icon icon={effectiveIcon} width={16} color={effectiveColor} />
            </Box>
          </Tooltip>
          <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
            {dump.displayName && (
              <Typography
                variant="caption"
                sx={{
                  fontSize: '0.7rem',
                  fontWeight: isSelected ? 600 : 500,
                  display: 'block',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {dump.displayName}
              </Typography>
            )}
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{
                fontSize: '0.6rem',
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {dump.size} &middot; {dump.created ? new Date(dump.created).toLocaleString() : ''}
            </Typography>
          </Box>
          {isDeleting ? (
            <CircularProgress size={14} />
          ) : (
            <IconButton
              size="small"
              aria-label="Delete dump"
              onClick={e => {
                e.stopPropagation();
                setDeleteConfirmPVC(dump.name);
              }}
              sx={{ p: 0.25, flexShrink: 0 }}
            >
              <Icon icon="mdi:delete-outline" width={14} />
            </IconButton>
          )}
        </Box>
      </Box>
    );
  };

  // ─── Onboarding CTA: first dump creation ─────────────────────────
  const renderFirstDumpCTA = () => (
    <Box display="flex" alignItems="center" justifyContent="center" sx={{ flex: 1, minHeight: 0 }}>
      <Box sx={{ maxWidth: 520, textAlign: 'center' }}>
        <Icon icon="mdi:memory" width={56} style={{ opacity: 0.6 }} />
        <Typography variant="h6" sx={{ mt: 1.5, fontWeight: 700, fontSize: '1.1rem' }}>
          Memory Forensics
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.6 }}>
          Capture a full memory dump of the running VM and analyze it with{' '}
          <Tooltip title={`Image: ${getForensicSettings().toolboxImage}`} arrow placement="top">
            <span
              style={{
                fontWeight: 600,
                cursor: 'help',
                borderBottom: '1px dotted',
              }}
            >
              Volatility3
            </span>
          </Tooltip>{' '}
          directly inside the cluster. Detect rootkits, inspect processes, recover credentials, and
          audit kernel modules — all from a live or post-mortem dump.
        </Typography>

        <Box
          sx={{
            display: 'flex',
            gap: 2,
            mt: 2.5,
            justifyContent: 'center',
            flexWrap: 'wrap',
          }}
        >
          {[
            { icon: 'mdi:harddisk', text: `PVC: ${suggestedSize} (auto-sized)` },
            {
              icon: hasKernelInfo ? 'mdi:check-decagram' : 'mdi:alert-outline',
              text: hasKernelInfo
                ? `Kernel: ${kernelRelease}`
                : 'No guest agent — manual symbols needed',
              color: hasKernelInfo ? '#3e8635' : '#f0ab00',
            },
            { icon: 'mdi:shield-search', text: 'Process, network & malware analysis' },
            { icon: 'mdi:label-outline', text: 'Label dumps with friendly names' },
          ].map((item, i) => (
            <Box
              key={i}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.75,
                bgcolor: 'action.hover',
                borderRadius: 1,
                px: 1.5,
                py: 0.75,
              }}
            >
              <Icon icon={item.icon} width={16} color={item.color} />
              <Typography variant="caption" sx={{ fontSize: '0.75rem' }}>
                {item.text}
              </Typography>
            </Box>
          ))}
        </Box>

        <Box sx={{ mt: 3 }}>
          {isRunning ? (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
              Create your first memory dump using <strong>New Dump</strong> in the sidebar.
            </Typography>
          ) : (
            <Alert
              severity="info"
              icon={<Icon icon="mdi:information" width={18} />}
              sx={{ textAlign: 'left', justifyContent: 'center' }}
            >
              VM must be running to create a memory dump.
            </Alert>
          )}
        </Box>
      </Box>
    </Box>
  );

  // ─── Main content: selected dump details ─────────────────────────
  const renderMainContent = () => {
    if (!selectedDump || !selectedDumpPVC) {
      if (dumpPVCs.length === 0) {
        return renderFirstDumpCTA();
      }
      return (
        <Box
          display="flex"
          alignItems="center"
          justifyContent="center"
          sx={{ flex: 1, minHeight: 0 }}
        >
          <Box textAlign="center" sx={{ opacity: 0.5 }}>
            <Icon icon="mdi:cursor-default-click" width={48} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Select a dump from the sidebar to view details.
            </Typography>
          </Box>
        </Box>
      );
    }

    const dumpIsInProgress =
      selectedDumpPVC.isActive && selectedDumpPVC.activePhase === 'InProgress';
    const dumpIsCompleted = selectedIsCompleted;
    const dumpIsFailed = selectedDumpPVC.isActive && selectedDumpPVC.activePhase === 'Failed';

    return (
      <Box display="flex" flexDirection="column" gap={1.5} sx={{ flex: 1, minHeight: 0 }}>
        {/* Dump header — compact single line */}
        <Box display="flex" alignItems="center" gap={0.75} flexShrink={0}>
          <Tooltip
            title={
              selectedDumpPVC.isActive && selectedDumpPVC.activePhase
                ? selectedDumpPVC.activePhase
                : selectedDumpPVC.phase === 'Bound'
                ? 'Completed'
                : selectedDumpPVC.phase
            }
            arrow
          >
            <Box sx={{ display: 'flex', flexShrink: 0 }}>
              <Icon
                icon={
                  selectedDumpPVC.isActive
                    ? getDumpPhaseIcon(selectedDumpPVC.activePhase)
                    : selectedDumpPVC.phase === 'Bound'
                    ? 'mdi:check-circle'
                    : 'mdi:harddisk'
                }
                width={18}
                color={
                  selectedDumpPVC.isActive
                    ? getDumpPhaseColor(selectedDumpPVC.activePhase)
                    : selectedDumpPVC.phase === 'Bound'
                    ? getDumpPhaseColor('Completed')
                    : undefined
                }
              />
            </Box>
          </Tooltip>
          {editingName ? (
            <TextField
              size="small"
              value={editNameValue}
              onChange={e => setEditNameValue(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') saveDumpName(selectedDump!, editNameValue);
                if (e.key === 'Escape') setEditingName(false);
              }}
              onBlur={() => saveDumpName(selectedDump!, editNameValue)}
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              placeholder="Display name..."
              InputProps={{ sx: { fontSize: '0.75rem', py: 0 } }}
              sx={{ width: 200 }}
            />
          ) : (
            <>
              <Typography
                variant="caption"
                fontWeight={600}
                sx={{ fontSize: '0.8rem', cursor: 'pointer' }}
                noWrap
                onClick={() => {
                  setEditNameValue(selectedDumpPVC.displayName || '');
                  setEditingName(true);
                }}
              >
                {selectedDumpPVC.displayName || selectedDump}
              </Typography>
              <Tooltip title="Rename" arrow>
                <IconButton
                  size="small"
                  aria-label="Rename dump"
                  onClick={() => {
                    setEditNameValue(selectedDumpPVC.displayName || '');
                    setEditingName(true);
                  }}
                  sx={{ p: 0.25 }}
                >
                  <Icon icon="mdi:pencil-outline" width={14} />
                </IconButton>
              </Tooltip>
            </>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem' }}>
            {selectedDumpPVC.size}
          </Typography>
          {selectedDumpPVC.created && (
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem' }}>
              {new Date(selectedDumpPVC.created).toLocaleString()}
            </Typography>
          )}
          <Box flex={1} />
          {dumpIsCompleted && (
            <CopyableCommand
              command={`virtctl memory-dump download ${vmName} -n ${namespace} --output=dump.gz`}
            />
          )}
          {selectedDumpPVC.isActive && (dumpIsCompleted || dumpIsFailed) && (
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              onClick={() => removeDump()}
              startIcon={<Icon icon="mdi:close-circle-outline" width={14} />}
              sx={{ fontSize: '0.7rem', py: 0.25 }}
            >
              Deselect
            </Button>
          )}
        </Box>

        {dumpIsInProgress && <LinearProgress sx={{ borderRadius: 1, flexShrink: 0 }} />}

        {pvcProblem && selectedDumpPVC.phase === 'Pending' && (
          <Alert severity="error" sx={{ flexShrink: 0, wordBreak: 'break-word' }}>
            The dump volume cannot be created, so the dump will not finish. {pvcProblem}
            <br />
            Remove this dump and start a new one with a larger PVC Size (e.g. the class minimum) or
            on another storage class.
          </Alert>
        )}

        {dumpStatus?.message && selectedDumpPVC.isActive && (
          <Alert severity={dumpIsFailed ? 'error' : 'info'} sx={{ flexShrink: 0 }}>
            {dumpStatus.message}
          </Alert>
        )}

        {/* Forensic Analysis section */}
        {dumpIsCompleted && (
          <Box display="flex" flexDirection="column" gap={1} sx={{ flex: 1, minHeight: 0 }}>
            {/* Pre-launch landing page */}
            {analysisPodStatus === 'none' && (
              <Box
                display="flex"
                alignItems="center"
                justifyContent="center"
                sx={{ flex: 1, minHeight: 0 }}
              >
                <Box sx={{ maxWidth: 540, textAlign: 'center' }}>
                  <Icon icon="mdi:flask" width={48} style={{ opacity: 0.6 }} />
                  <Typography variant="h6" sx={{ mt: 1, fontWeight: 700, fontSize: '1rem' }}>
                    Forensic Analysis Pod
                  </Typography>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 0.75, lineHeight: 1.6 }}
                  >
                    Launch a{' '}
                    <Tooltip title={getForensicSettings().toolboxImage} arrow placement="top">
                      <span style={{ fontWeight: 600, cursor: 'help', borderBottom: '1px dotted' }}>
                        Volatility3
                      </span>
                    </Tooltip>{' '}
                    pod with the dump volume mounted at <code>/dump</code>.
                    {hasKernelInfo
                      ? ` ISF symbols for ${kernelRelease} will be auto-mounted via init container.`
                      : ' Symbols will need to be provided manually (no guest agent).'}
                  </Typography>

                  {/* Kernel status inline */}
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 1,
                      mt: 2,
                      bgcolor: 'action.hover',
                      borderRadius: 1,
                      px: 2,
                      py: 1,
                    }}
                  >
                    <Icon
                      icon={hasKernelInfo ? 'mdi:check-decagram' : 'mdi:alert-outline'}
                      width={18}
                      color={hasKernelInfo ? '#3e8635' : '#f0ab00'}
                    />
                    <Typography variant="caption" sx={{ fontSize: '0.8rem' }}>
                      {hasKernelInfo ? (
                        <>
                          Kernel: <strong>{kernelRelease}</strong> — ISF image:{' '}
                          <code style={{ fontSize: '0.7rem' }}>
                            {getForensicSettings().isfRegistry}/{getForensicSettings().isfRepo}:
                            {kernelRelease}
                            {getForensicSettings().isfSuffix}
                          </code>
                        </>
                      ) : (
                        <Tooltip
                          title="QEMU Guest Agent is not connected. Kernel cannot be detected automatically — you will need to provide vmlinux or ISF symbols manually."
                          arrow
                          placement="top"
                        >
                          <span style={{ cursor: 'help' }}>
                            Kernel: <strong>N/A</strong>{' '}
                            <Icon
                              icon="mdi:information-outline"
                              width={14}
                              style={{ verticalAlign: 'middle', opacity: 0.7 }}
                            />
                          </span>
                        </Tooltip>
                      )}
                    </Typography>
                  </Box>

                  {/* Feature hints */}
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 1.5,
                      mt: 2.5,
                      textAlign: 'left',
                    }}
                  >
                    {[
                      { icon: 'mdi:console', text: 'Interactive shell with vol-qemu wrapper' },
                      {
                        icon: 'mdi:book-open-variant',
                        text: 'Command reference sidebar with click-to-run',
                      },
                      { icon: 'mdi:rename', text: 'Rename dumps with friendly labels' },
                      {
                        icon: 'mdi:delete-clock',
                        text: 'Cleanup prompt on close — or keep pod for later',
                      },
                    ].map((hint, i) => (
                      <Box
                        key={i}
                        sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.75 }}
                      >
                        <Icon icon={hint.icon} width={18} style={{ opacity: 0.6, flexShrink: 0 }} />
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          sx={{ fontSize: '0.85rem' }}
                        >
                          {hint.text}
                        </Typography>
                      </Box>
                    ))}
                  </Box>

                  <Button
                    variant="contained"
                    onClick={launchAnalysisPod}
                    startIcon={<Icon icon="mdi:flask-outline" width={20} />}
                    sx={{ mt: 3, px: 4, py: 1 }}
                  >
                    Launch Analysis Pod
                  </Button>
                </Box>
              </Box>
            )}

            {analysisPodStatus === 'creating' && (
              <Box display="flex" alignItems="center" gap={1} flexShrink={0}>
                <CircularProgress size={16} />
                <Typography variant="body2">Creating analysis pod...</Typography>
                <Box flex={1} />
                {analysisPodName && (
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    onClick={deleteAnalysisPod}
                    startIcon={<Icon icon="mdi:cancel" width={14} />}
                    sx={{ fontSize: '0.75rem' }}
                  >
                    Cancel
                  </Button>
                )}
              </Box>
            )}

            {analysisPodStatus === 'waiting' && (
              <Box display="flex" flexDirection="column" gap={1} flexShrink={0}>
                <Box display="flex" alignItems="center" gap={1}>
                  <CircularProgress size={16} />
                  <Typography variant="body2">Waiting for analysis pod...</Typography>
                  {analysisPodDetail && (
                    <Chip
                      label={analysisPodDetail}
                      size="small"
                      variant="outlined"
                      color="warning"
                      sx={{ fontFamily: 'monospace', fontSize: '0.7rem' }}
                    />
                  )}
                  <Box flex={1} />
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    onClick={deleteAnalysisPod}
                    startIcon={<Icon icon="mdi:cancel" width={14} />}
                    sx={{ fontSize: '0.75rem' }}
                  >
                    Cancel
                  </Button>
                </Box>
                <LinearProgress sx={{ borderRadius: 1 }} />
              </Box>
            )}

            {analysisPodStatus === 'failed' && (
              <Box display="flex" alignItems="center" gap={1} flexShrink={0}>
                <Alert severity="error" sx={{ py: 0.5, flex: 1 }}>
                  Analysis pod failed or was terminated.
                  {analysisPodDetail ? ` (${analysisPodDetail})` : ''}
                </Alert>
                <Button
                  size="small"
                  variant="contained"
                  onClick={launchAnalysisPod}
                  startIcon={<Icon icon="mdi:restart" width={16} />}
                >
                  Retry
                </Button>
                {analysisPodName && (
                  <Button
                    size="small"
                    variant="outlined"
                    color="inherit"
                    onClick={deleteAnalysisPod}
                    startIcon={<Icon icon="mdi:delete" width={16} />}
                  >
                    Cleanup
                  </Button>
                )}
              </Box>
            )}

            {analysisPodStatus === 'deleting' && (
              <Box display="flex" alignItems="center" gap={1} flexShrink={0}>
                <CircularProgress size={16} />
                <Typography variant="body2">Deleting analysis pod...</Typography>
              </Box>
            )}

            {analysisPodStatus === 'running' && volQemu === 'missing' && (
              <Alert severity="warning" sx={{ flexShrink: 0 }}>
                <Typography variant="body2" sx={{ mb: 0.5 }}>
                  The toolbox image has no <code>vol-qemu</code>, and the pod could not download it
                  (no internet access from the pod?). KubeVirt memory dumps need it: plain{' '}
                  <code>vol</code> cannot read them, so the commands below will fail. Build a
                  toolbox image with it and set it as the Toolbox Image in the plugin Settings:
                </Typography>
                <Box
                  component="pre"
                  sx={{ m: 0, p: 1, fontSize: '0.75rem', bgcolor: 'action.hover', borderRadius: 1 }}
                >
                  {VOL_QEMU_DOCKERFILE}
                </Box>
              </Alert>
            )}

            {analysisPodStatus === 'running' && !showAnalysisTerminal && (
              <Box display="flex" alignItems="center" gap={1} flexShrink={0}>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setShowAnalysisTerminal(true)}
                  startIcon={<Icon icon="mdi:console" width={16} />}
                >
                  Open Terminal
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  onClick={() => setShowDeletePodConfirm(true)}
                  startIcon={<Icon icon="mdi:delete" width={14} />}
                >
                  Delete Pod
                </Button>
              </Box>
            )}

            {terminalMounted && (
              <Box
                sx={{
                  flex: 1,
                  minHeight: 0,
                  display: showTerminal ? 'flex' : 'none',
                  flexDirection: 'column',
                  gap: 0,
                }}
              >
                {/* Unified title bar */}
                <Box
                  display="flex"
                  alignItems="center"
                  gap={0.75}
                  sx={{
                    px: 1.5,
                    py: 0.5,
                    bgcolor: 'action.hover',
                    borderRadius: '4px 4px 0 0',
                    flexShrink: 0,
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    minHeight: 32,
                  }}
                >
                  {/* Left: kernel info */}
                  <Tooltip
                    title={
                      hasKernelInfo
                        ? `ISF: ${getForensicSettings().isfRegistry}/${
                            getForensicSettings().isfRepo
                          }:${kernelRelease}${getForensicSettings().isfSuffix}`
                        : 'QEMU Guest Agent not available — kernel not detected'
                    }
                    arrow
                    placement="top"
                  >
                    <Box display="flex" alignItems="center" gap={0.5} sx={{ cursor: 'help' }}>
                      <Icon
                        icon={hasKernelInfo ? 'mdi:check-circle' : 'mdi:alert-outline'}
                        width={13}
                        color={hasKernelInfo ? '#3e8635' : '#f0ab00'}
                      />
                      <Typography
                        variant="caption"
                        sx={{ fontSize: '0.7rem', fontFamily: 'monospace' }}
                      >
                        {hasKernelInfo ? kernelRelease : 'N/A'}
                      </Typography>
                    </Box>
                  </Tooltip>

                  {/* Center: status + pod identity */}
                  <Box flex={1} />
                  <Box display="flex" alignItems="center" gap={0.75}>
                    <Box
                      sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        bgcolor:
                          terminalStatus === 'connected'
                            ? '#3e8635'
                            : terminalStatus === 'connecting'
                            ? '#f0ab00'
                            : '#c9190b',
                        flexShrink: 0,
                      }}
                    />
                    <Typography
                      variant="caption"
                      sx={{ fontFamily: 'monospace', fontSize: '0.7rem', fontWeight: 500 }}
                    >
                      {terminalStatus}
                    </Typography>
                    <Divider orientation="vertical" flexItem sx={{ mx: 0.25 }} />
                    <Icon icon="mdi:flask" width={14} style={{ opacity: 0.7 }} />
                    <Typography
                      variant="caption"
                      sx={{ fontFamily: 'monospace', fontSize: '0.7rem', fontWeight: 600 }}
                    >
                      vol3 @ {analysisPodName}
                    </Typography>
                    {terminalStatus === 'disconnected' && (
                      <Button
                        size="small"
                        variant="contained"
                        onClick={() => terminalRef.current?.reconnect()}
                        startIcon={<Icon icon="mdi:refresh" width={14} />}
                        sx={{ py: 0, px: 1, fontSize: '0.7rem', minWidth: 0 }}
                      >
                        Reconnect
                      </Button>
                    )}
                  </Box>
                  <Box flex={1} />

                  {/* Right: window controls */}
                  {analysisPodDetail && (
                    <Chip
                      label={analysisPodDetail}
                      size="small"
                      variant="outlined"
                      color="warning"
                      sx={{ fontFamily: 'monospace', fontSize: '0.6rem', height: 18 }}
                    />
                  )}
                  <Tooltip title="Command Reference" arrow>
                    <IconButton
                      size="small"
                      aria-label="Toggle command reference"
                      onClick={() => setShowCmdRef(!showCmdRef)}
                      sx={{
                        p: 0.25,
                        bgcolor: showCmdRef ? 'action.selected' : undefined,
                        borderRadius: 0.5,
                      }}
                    >
                      <Icon icon="mdi:help-circle-outline" width={16} />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Fullscreen" arrow>
                    <IconButton
                      size="small"
                      aria-label="Toggle fullscreen"
                      onClick={() => terminalRef.current?.toggleFullscreen()}
                      sx={{ p: 0.25, borderRadius: 0.5 }}
                    >
                      <Icon icon="mdi:fullscreen" width={16} />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Close & delete pod" arrow>
                    <IconButton
                      size="small"
                      aria-label="Close and delete analysis pod"
                      onClick={() => setShowDeletePodConfirm(true)}
                      sx={{ p: 0.25, borderRadius: 0.5, color: 'error.main' }}
                    >
                      <Icon icon="mdi:close" width={16} />
                    </IconButton>
                  </Tooltip>
                </Box>

                {/* Terminal + sidebar */}
                <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 1.5 }}>
                  <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                    <PodExecTerminal
                      ref={terminalRef}
                      podName={analysisPodName!}
                      namespace={namespace}
                      container={analysisPodContainer}
                      connectMessage="Connecting to Volatility3 analysis pod... Dump is at /dump/"
                      shellInit={`export PATH=${VOL_QEMU_DIR}:$PATH`}
                      hideToolbar
                      onStatusChange={setTerminalStatus}
                    />
                  </Box>

                  {/* Command Reference sidebar */}
                  {showCmdRef && (
                    <Box
                      sx={{
                        width: 280,
                        flexShrink: 0,
                        bgcolor: 'background.paper',
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: 1,
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        position: 'relative',
                        zIndex: 2,
                      }}
                    >
                      <Box
                        sx={{ px: 1.5, py: 1, borderBottom: '1px solid', borderColor: 'divider' }}
                      >
                        <Box display="flex" alignItems="center" gap={0.5}>
                          <Icon icon="mdi:flask" width={16} />
                          <Typography
                            variant="subtitle2"
                            fontWeight={700}
                            sx={{ fontSize: '0.8rem' }}
                          >
                            Forensic Commands
                          </Typography>
                          <Box flex={1} />
                          <IconButton
                            size="small"
                            aria-label="Close forensic commands"
                            onClick={() => setShowCmdRef(false)}
                            sx={{ p: 0.25 }}
                          >
                            <Icon icon="mdi:close" width={16} />
                          </IconButton>
                        </Box>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ fontSize: '0.7rem' }}
                        >
                          Click to execute, copy icon to clipboard
                        </Typography>
                      </Box>
                      <Box sx={{ flex: 1, overflow: 'auto', p: 1 }}>
                        {getForensicCommands().map((group, idx) => (
                          <Box key={group.category}>
                            {idx > 0 && <Divider sx={{ my: 0.75 }} />}
                            <Typography
                              variant="caption"
                              fontWeight={700}
                              color="text.secondary"
                              sx={{
                                textTransform: 'uppercase',
                                fontSize: '0.6rem',
                                letterSpacing: 0.5,
                                display: 'block',
                                mb: 0.5,
                              }}
                            >
                              {group.category}
                            </Typography>
                            <Box display="flex" flexDirection="column" gap={0.5}>
                              {group.commands.map(cmd => (
                                <ForensicCommandChip
                                  key={cmd.label}
                                  cmd={cmd}
                                  onExec={command => {
                                    terminalRef.current?.inject(command + '\n');
                                  }}
                                />
                              ))}
                            </Box>
                          </Box>
                        ))}
                      </Box>
                    </Box>
                  )}
                </Box>
                {/* close Terminal + sidebar flex row */}
              </Box>
            )}
          </Box>
        )}

        {/* Not completed — show waiting state for non-active dumps */}
        {!dumpIsCompleted && !dumpIsInProgress && !dumpIsFailed && !selectedDumpPVC.isActive && (
          <Box
            display="flex"
            flexDirection="column"
            alignItems="center"
            justifyContent="center"
            sx={{ flex: 1, opacity: 0.5 }}
          >
            <Icon icon="mdi:harddisk" width={40} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              This PVC exists but has no active dump association.
            </Typography>
            <Typography variant="caption" color="text.secondary">
              You can delete it from the sidebar or reuse its name for a new dump.
            </Typography>
          </Box>
        )}
      </Box>
    );
  };

  return (
    <Box display="flex" gap={1.5} sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
      {/* ─── Main content area ─── */}
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: showTerminal ? 'hidden' : 'auto',
        }}
      >
        {renderMainContent()}
      </Box>

      {/* ─── Right sidebar ─── */}
      <Box
        sx={{
          width: sidebarOpen ? 280 : 40,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 1,
          overflow: 'hidden',
          transition: 'width 0.2s ease',
        }}
      >
        {/* Sidebar header */}
        <Box
          sx={{
            px: sidebarOpen ? 1.5 : 0.5,
            py: 0.75,
            borderBottom: '1px solid',
            borderColor: 'divider',
            display: 'flex',
            alignItems: 'center',
            justifyContent: sidebarOpen ? 'flex-start' : 'center',
            gap: 0.5,
          }}
        >
          <Tooltip title={sidebarOpen ? 'Collapse' : 'Memory Dumps'} arrow placement="left">
            <IconButton
              size="small"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              sx={{ p: 0.25 }}
              aria-label="Toggle sidebar"
            >
              <Icon icon={sidebarOpen ? 'mdi:chevron-right' : 'mdi:memory'} width={18} />
            </IconButton>
          </Tooltip>
          {sidebarOpen && (
            <>
              <Typography variant="subtitle2" fontWeight={700} sx={{ fontSize: '0.8rem' }}>
                Memory Dumps
              </Typography>
              <Box flex={1} />
              <Chip
                label={dumpPVCs.length}
                size="small"
                sx={{
                  height: 20,
                  fontSize: '0.7rem',
                  fontWeight: 600,
                  '& .MuiChip-label': { px: 0.75 },
                }}
              />
              <Tooltip title="Refresh" arrow>
                <IconButton
                  size="small"
                  onClick={() => fetchDumpPVCs()}
                  sx={{ p: 0.25 }}
                  aria-label="Refresh dumps"
                >
                  <Icon icon="mdi:refresh" width={16} />
                </IconButton>
              </Tooltip>
            </>
          )}
        </Box>

        {/* Dump list */}
        <Box
          sx={{
            flex: 1,
            overflow: 'auto',
            p: sidebarOpen ? 1 : 0,
            display: sidebarOpen ? 'flex' : 'none',
            flexDirection: 'column',
            gap: 0.75,
          }}
        >
          {dumpPVCs.length === 0 && (
            <Box sx={{ textAlign: 'center', py: 3, opacity: 0.5 }}>
              <Icon icon="mdi:package-variant" width={32} />
              <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                No dumps found
              </Typography>
            </Box>
          )}
          {dumpPVCs.map(dump => renderDumpItem(dump))}
        </Box>

        {sidebarOpen && <Divider />}

        {/* New dump section */}
        <Box sx={{ p: 1.5, display: sidebarOpen ? 'block' : 'none' }}>
          {!showNewDumpForm ? (
            <Button
              fullWidth
              variant="outlined"
              onClick={() => {
                setPvcName(`${vmName}-memdump-${Date.now().toString(36)}`);
                setDumpDisplayName('');
                setShowNewDumpForm(true);
              }}
              disabled={!isRunning || isInProgress}
              startIcon={<Icon icon="mdi:plus" width={16} />}
              sx={{ fontSize: '0.8rem' }}
            >
              New Dump
            </Button>
          ) : (
            <Box display="flex" flexDirection="column" gap={1}>
              <Box display="flex" alignItems="center" gap={0.5}>
                <Icon icon="mdi:plus-circle" width={16} />
                <Typography variant="caption" fontWeight={700}>
                  New Memory Dump
                </Typography>
                <Box flex={1} />
                <IconButton
                  size="small"
                  onClick={() => setShowNewDumpForm(false)}
                  sx={{ p: 0.25 }}
                  aria-label="Close new dump form"
                >
                  <Icon icon="mdi:close" width={14} />
                </IconButton>
              </Box>
              <Box display="flex" alignItems="center" gap={0.5}>
                <Chip
                  icon={<Icon icon="mdi:memory" width={12} />}
                  label={vmMemory}
                  size="small"
                  variant="outlined"
                  sx={{ fontSize: '0.65rem', height: 20, '& .MuiChip-label': { px: 0.5 } }}
                />
                <Chip
                  icon={<Icon icon="mdi:harddisk" width={12} />}
                  label={`PVC: ${dumpSize}`}
                  size="small"
                  variant="outlined"
                  sx={{ fontSize: '0.65rem', height: 20, '& .MuiChip-label': { px: 0.5 } }}
                />
              </Box>
              <TextField
                label="Display Name (optional)"
                value={dumpDisplayName}
                onChange={e => setDumpDisplayName(e.target.value)}
                size="small"
                fullWidth
                placeholder="e.g. Pre-upgrade snapshot"
                InputProps={{ sx: { fontSize: '0.75rem' } }}
                InputLabelProps={{ sx: { fontSize: '0.8rem' } }}
              />
              <TextField
                label="PVC Name"
                value={pvcName}
                onChange={e => setPvcName(e.target.value)}
                size="small"
                fullWidth
                InputProps={{ sx: { fontFamily: 'monospace', fontSize: '0.75rem' } }}
                InputLabelProps={{ sx: { fontSize: '0.8rem' } }}
              />
              <TextField
                label="PVC Size"
                value={customSize}
                placeholder={suggestedSize}
                onChange={e => setCustomSize(e.target.value)}
                size="small"
                fullWidth
                error={!!dumpSizeError}
                helperText={
                  dumpSizeError ||
                  `Blank = ${suggestedSize} (auto). Larger if the storage class has a minimum size`
                }
                inputProps={{ 'aria-label': 'PVC Size' }}
                InputProps={{ sx: { fontFamily: 'monospace', fontSize: '0.75rem' } }}
                InputLabelProps={{ shrink: true, sx: { fontSize: '0.8rem' } }}
                FormHelperTextProps={{ sx: { fontSize: '0.65rem' } }}
              />
              <FormControl size="small" fullWidth>
                <InputLabel sx={{ fontSize: '0.8rem' }}>Storage Class</InputLabel>
                <Select
                  value={selectedSC}
                  onChange={e => setSelectedSC(e.target.value)}
                  label="Storage Class"
                  sx={{ fontSize: '0.8rem' }}
                >
                  {storageClasses.map(sc => (
                    <MenuItem key={sc} value={sc} sx={{ fontSize: '0.8rem' }}>
                      {sc}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              {hugepages && (
                <Alert severity="warning" sx={{ fontSize: '0.75rem', py: 0.5 }}>
                  This VM's memory ({vmMemory}) uses {hugepages} hugepages, so its launcher pod only
                  has its overhead (about 300Mi) as normal memory. On larger hugepage VMs (seen at
                  8Gi) the launcher is killed during the dump and the <strong>VM restarts</strong>.
                  Giving the VM headroom avoids it: <code>resources.limits.memory</code> above{' '}
                  <code>memory.guest</code> (needs a restart).
                  <FormControlLabel
                    sx={{ display: 'flex', mt: 0.5 }}
                    control={
                      <Checkbox
                        size="small"
                        checked={hugepagesAccepted}
                        onChange={e => setHugepagesAccepted(e.target.checked)}
                      />
                    }
                    label={
                      <Typography sx={{ fontSize: '0.75rem' }}>
                        Dump anyway: the VM may restart
                      </Typography>
                    }
                  />
                </Alert>
              )}
              <Button
                variant="contained"
                onClick={triggerDump}
                disabled={
                  loading ||
                  !pvcName.trim() ||
                  !isRunning ||
                  !!dumpSizeError ||
                  (!!hugepages && !hugepagesAccepted)
                }
                startIcon={
                  loading ? (
                    <CircularProgress size={14} />
                  ) : (
                    <Icon icon="mdi:download-circle" width={16} />
                  )
                }
                fullWidth
                sx={{ fontSize: '0.8rem' }}
              >
                {loading ? 'Dumping...' : 'Dump'}
              </Button>
            </Box>
          )}
        </Box>
      </Box>

      {/* Delete PVC confirmation */}
      <ConfirmDialog
        open={!!deleteConfirmPVC}
        title={`Delete ${deleteConfirmPVC}?`}
        message={`This will permanently delete the PVC "${deleteConfirmPVC}" and any associated analysis pod. This action cannot be undone.`}
        confirmLabel="Delete"
        onCancel={() => setDeleteConfirmPVC(null)}
        onConfirm={async () => {
          const pvc = deleteConfirmPVC;
          setDeleteConfirmPVC(null);
          if (pvc) await deletePVC(pvc);
        }}
      />

      {/* Delete analysis pod confirmation */}
      <ConfirmDialog
        open={showDeletePodConfirm}
        title="Delete analysis pod?"
        message={`This will delete the Volatility3 analysis pod "${
          analysisPodName || ''
        }". Any running forensic commands will be terminated.`}
        confirmLabel="Delete Pod"
        onCancel={() => setShowDeletePodConfirm(false)}
        onConfirm={() => {
          setShowDeletePodConfirm(false);
          deleteAnalysisPod();
        }}
      />
    </Box>
  );
}
