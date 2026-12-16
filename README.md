# Headlamp KubeVirt Plugin

[![Build](https://github.com/naval-group/headlamp-kubevirt/actions/workflows/build.yml/badge.svg)](https://github.com/naval-group/headlamp-kubevirt/actions/workflows/build.yml)
[![CodeQL](https://github.com/naval-group/headlamp-kubevirt/actions/workflows/codeql.yml/badge.svg)](https://github.com/naval-group/headlamp-kubevirt/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/naval-group/headlamp-kubevirt/badge)](https://scorecard.dev/viewer/?uri=github.com/naval-group/headlamp-kubevirt)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/12240/badge)](https://www.bestpractices.dev/projects/12240)
[![ArtifactHub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/headlamp-kubevirt)](https://artifacthub.io/packages/headlamp/headlamp-kubevirt/headlamp_kubevirt)
[![GHCR](https://img.shields.io/badge/GHCR-naval--group%2Fheadlamp--kubevirt-blue?logo=github)](https://github.com/naval-group/headlamp-kubevirt/pkgs/container/headlamp-kubevirt)
[![Release](https://img.shields.io/github/v/release/naval-group/headlamp-kubevirt?logo=github)](https://github.com/naval-group/headlamp-kubevirt/releases/latest)
[![License](https://img.shields.io/github/license/naval-group/headlamp-kubevirt)](https://github.com/naval-group/headlamp-kubevirt/blob/main/LICENSE)
[![KubeVirt](https://img.shields.io/badge/KubeVirt-v1.2--v1.8-326CE5?logo=kubernetes&logoColor=white)](https://kubevirt.io)
[![Headlamp](https://img.shields.io/badge/Headlamp-%E2%89%A5%200.24.0-FFC107)](https://headlamp.dev)
[![Stars](https://img.shields.io/github/stars/naval-group/headlamp-kubevirt)](https://github.com/naval-group/headlamp-kubevirt/stargazers)

A comprehensive [Headlamp](https://headlamp.dev) plugin for managing [KubeVirt](https://kubevirt.io) virtual machines in Kubernetes.

Originally based on the excellent work from [buttahtoast](https://github.com/buttahtoast/headlamp-plugins/tree/main/kubevirt).

> **Disclaimer:** This is an independent community plugin. It is not maintained by, affiliated with,
> or endorsed by the [KubeVirt](https://kubevirt.io) project. For KubeVirt issues, please use the
> [KubeVirt issue tracker](https://github.com/kubevirt/kubevirt/issues). For issues with this plugin,
> please use [our issue tracker](https://github.com/naval-group/headlamp-kubevirt/issues).

## Features

- **Virtual Machines** - Full lifecycle management (create, start, stop, restart, force stop, migrate, pause, clone, snapshot, export, launch more like this, save as template), bulk actions, compare up to 3 VMs, VNC console with send keys, serial terminal with auto-resize, live per-VM metrics, desktop/tablet device auto-detection
- **CD-ROM** - Add SATA CD-ROM drives and insert, change or eject ISO discs (DataVolumes/PVCs) from the VM details page or the VNC console toolbar, live on running VMs with KubeVirt declarative volume hotplug (`DeclarativeHotplugVolumes`, Beta and on by default from v1.9; the deprecated `HotplugVolumes` gate must not be enabled)
- **VM Doctor** - Per-VM diagnostic panel with conditions, events, metrics, PromQL querier, guest OS info, VM/pod shell with virsh command reference, logs, YAML, memory dump with Volatility3 forensic analysis, and disk inspector
- **VM Templates** - Create, manage, and instantiate VirtualMachineTemplates with parameter substitution. One-click "Save as Template" from any VM
- **Image Catalog** - Built-in OS images and custom entries via ConfigMaps, with hide/show toggle and icon picker. See [Image Catalog docs](docs/image-catalog/README.md)
- **Instance Types & Preferences** - Browse and manage VirtualMachineClusterInstanceTypes and VirtualMachineClusterPreferences
- **Bootable Volumes** - Manage DataSources, DataVolumes (HTTP, Registry, S3, PVC, Upload), and DataImportCrons for OS images
- **Networking** - Create and manage Network Attachment Definitions (Multus CNI)
- **Live Migration** - Monitor VirtualMachineInstanceMigrations, volume live migration support (VolumeMigration)
- **Snapshots & Exports** - Create and restore VM snapshots, export VMs
- **Overview Dashboard** - Cluster-wide VM status, Prometheus-powered metrics (CPU, memory, network, storage top consumers)
- **Settings** - KubeVirt/CDI version info, system health monitoring (component status, REST errors, API latency, VMI phase transitions), configurable metrics endpoint (Prometheus, Thanos, Mimir), plugin features (VM delete protection, forensic toolbox, disk inspector), feature gates with maturity labels (GA/Beta/Alpha/Deprecated/Always On) and version-aware detection, RBAC aggregation, common instance types deployment, Prometheus monitoring (ServiceMonitor)

## Screenshots

### Overview Dashboard

Prometheus-powered top consumers for CPU, memory, network, and storage across all VMs.

![Overview Dashboard](screenshots/overview-dashboard.png)

### Virtual Machine Management

Full lifecycle management with context menu actions: Start, Stop, Restart, Pause, Force Stop, Migrate, Protect, VM Doctor, Snapshot, Clone, Launch More Like This, Save as Template, Edit, View YAML, and Delete. Multi-select rows for bulk actions (start, stop, migrate, delete) or compare up to 3 VMs side-by-side across metadata, spec, and status fields.

![VM List](screenshots/vm-list-actions.png)

![VM Bulk Actions & Compare](screenshots/vm-bulk-actions.png)

![VM Compare](screenshots/vm-compare.png)

### VM Details

Detailed view showing status, CPU, memory, memory overhead, node placement, guest OS, kernel, reboot policy, and links to the VMI and virt-launcher pod. Action buttons in the top bar and a floating shortcut bar provide quick access to all VM operations. Provisioning status section tracks DataVolume import progress.

![VM Details](screenshots/vm-details.png)

Scroll down for network interfaces, disks and volumes with volume live migration button, GPUs and host devices, snapshots, exports, migrations, and live CPU/memory/network/storage metrics charts.

![VM Details - Sections](screenshots/vm-details-sections.png)

![VM Details - Metrics](screenshots/vm-details-metrics.png)

### Console Access

Built-in serial console with auto-resize and VNC console with send keys support. Automatically detects desktop VMs and suggests tablet device attachment for proper mouse tracking.

|                  Serial Console                   |                 VNC Console                 |
| :-----------------------------------------------: | :-----------------------------------------: |
| ![Serial Console](screenshots/serial-console.png) | ![VNC Console](screenshots/vnc-console.png) |

### Create Virtual Machine

Guided VM creation with Form, Editor, Documentation, and Upload tabs. Configure name, boot source (DataSource, Registry, HTTP, S3, PVC, Upload, Blank, Image Catalog), resources, network interfaces, disks, devices (GPU/PCI passthrough, vTPM, watchdog), scheduling, and advanced options.

![Create VM](screenshots/create-vm.png)

### Instance Types & Preferences

Browse and manage VirtualMachineClusterInstanceTypes and VirtualMachineClusterPreferences.

|                  Instance Types                   |                 Preferences                 |
| :-----------------------------------------------: | :-----------------------------------------: |
| ![Instance Types](screenshots/instance-types.png) | ![Preferences](screenshots/preferences.png) |

### Storage

Manage DataSources and DataImportCrons for automated OS image imports.

|                 DataSources                 |                      Create DataImportCron                      |
| :-----------------------------------------: | :-------------------------------------------------------------: |
| ![DataSources](screenshots/datasources.png) | ![Create DataImportCron](screenshots/create-dataimportcron.png) |

### Networking

Create and manage Network Attachment Definitions with support for Bridge, Macvlan, IPvlan, VLAN, Host Device, SR-IOV, PTP, and TAP types.

![Create NAD](screenshots/create-nad.png)

### Live Migration

Monitor VirtualMachineInstanceMigrations with source/target node tracking and status.

![Migrations](screenshots/migrations.png)

### VM Templates

Create, edit, and instantiate VirtualMachineTemplates with parameter substitution. Save any existing VM as a template with one click from the VM list or details page. Process templates to create new VMs by filling in parameter values.

![VM Templates](docs/screenshots/vm-templates.png)

### VM Doctor

Per-VM diagnostic panel accessible from the VM details page. Provides a unified view of everything related to a VM across multiple tabs.

**Conditions** - Aggregated conditions from the VirtualMachine, VirtualMachineInstance, Pod, and DataVolumes. Highlights conditions that need attention.

![VM Doctor - Conditions](docs/screenshots/vm-doctor-conditions.png)

**Events** - Filtered Kubernetes events related to the VM, with type filtering and search.

![VM Doctor - Events](docs/screenshots/vm-doctor-events.png)

**Metrics** - Live CPU, memory, network throughput, storage throughput, storage IOPS, and swap activity charts powered by Prometheus.

![VM Doctor - Metrics](docs/screenshots/vm-doctor-metrics.png)

**Guest Info** - Operating system details, logged-in users, filesystems with usage bars, and network interfaces. Requires the QEMU guest agent.

![VM Doctor - Guest Info](docs/screenshots/vm-doctor-guest-info.png)

**Pod Shell** - Direct shell access to the virt-launcher compute container with a command reference sidebar. Click-to-run virsh commands for VM status, resources, configuration, and diagnostics.

![VM Doctor - Pod Shell](docs/screenshots/vm-doctor-pod-shell.png)

**Memory Dump** - Trigger and download VM memory dumps. Launch a Volatility3 forensic analysis pod with ISF symbol auto-detection, interactive shell, and command reference sidebar.

![VM Doctor - Memory Dump](docs/screenshots/vm-doctor-memory-dump.png)

**Disk Inspector** - Boot a lightweight Alpine VM with the selected disk(s) attached as secondary block devices. Browse files, inspect partitions, repair bootloaders, and check installed packages.

![VM Doctor - Disk Inspector](docs/screenshots/vm-doctor-disk-inspector.png)

### Image Catalog

Browse built-in OS images and add custom entries via ConfigMaps. Hide/show images from pickers, searchable by name and category. See [Image Catalog documentation](docs/image-catalog/README.md) for details on adding custom entries.

![Image Catalog](docs/image-catalog/catalog-overview.png)

### Settings

KubeVirt and CDI version information with system health monitoring powered by Prometheus (component status, REST client errors, API latency, VMI phase transitions, vCPU wait time).

![Settings](screenshots/settings.png)

Plugin features section for VM delete protection (ValidatingAdmissionPolicy), forensic toolbox configuration (Volatility3 images), and disk inspector image settings.

![Plugin Features](screenshots/settings-plugin-features.png)

General configuration with configurable metrics endpoint (supports Prometheus, Thanos, Grafana Mimir via service picker or manual URL), Prometheus monitoring (ServiceMonitor), RBAC aggregation, common instance types deployment, and memory overcommit settings.

![General Configuration](screenshots/settings-general-config.png)

Feature gates with maturity labels (GA, Beta, Alpha, Deprecated) and "Always On" indicators for gates that are enabled by default based on the detected KubeVirt version. Categorized by Storage, Network, Compute, Devices, Security, Migration, Display, and Other.

![Feature Gates](screenshots/feature-gates.png)

## Prerequisites

- Kubernetes cluster with [KubeVirt](https://kubevirt.io/user-guide/cluster_admin/installation/) installed
- [CDI (Containerized Data Importer)](https://github.com/kubevirt/containerized-data-importer) for storage features
- Headlamp >= 0.24.0

## Installation

### Option 1: Desktop App (Plugin Mode)

For users running the Headlamp desktop application (Linux, macOS, Windows).

#### From Release Artifact

1. Download the latest `headlamp-kubevirt-*.tar.gz` from the [Releases](https://github.com/naval-group/headlamp-kubevirt/releases) page

2. Extract to your Headlamp plugins directory (the archive creates the `kubevirt/` folder automatically):

   **Linux (native)**

   ```bash
   tar -xzf headlamp-kubevirt-*.tar.gz -C ~/.config/Headlamp/plugins/
   ```

   **Linux (Flatpak)**

   ```bash
   tar -xzf headlamp-kubevirt-*.tar.gz -C ~/.var/app/io.kinvolk.Headlamp/config/Headlamp/plugins/
   ```

   **macOS**

   ```bash
   tar -xzf headlamp-kubevirt-*.tar.gz -C ~/Library/Application\ Support/Headlamp/plugins/
   ```

   **Windows (PowerShell)**

   ```powershell
   tar -xzf headlamp-kubevirt-*.tar.gz -C "$env:APPDATA\Headlamp\Config\plugins\"
   ```

3. Restart (or reload) Headlamp

#### From Source

```bash
git clone https://github.com/naval-group/headlamp-kubevirt.git
cd headlamp-kubevirt
npm install
npm run build
```

Then copy the files to the appropriate plugins directory:

```bash
mkdir -p ~/.var/app/io.kinvolk.Headlamp/config/Headlamp/plugins/kubevirt
cp dist/main.js package.json ~/.var/app/io.kinvolk.Headlamp/config/Headlamp/plugins/kubevirt/
```

### Option 2: In-Cluster (Plugin Manager)

**Recommended for in-cluster deployments.** Headlamp's official
[plugin manager](https://headlamp.dev/docs/latest/installation/in-cluster/#plugin-management)
runs a sidecar that installs this plugin straight from ArtifactHub, verifies its
checksum, and keeps the artifact cached — no custom image or init container to
build and maintain. With `config.watchPlugins` enabled it also picks up new
versions without recreating the Pod.

#### Using Helm

Enable `pluginsManager` in the
[official Helm chart](https://headlamp.dev/docs/latest/installation/in-cluster/)
and point it at this plugin's ArtifactHub package:

```yaml
# values.yaml
pluginsManager:
  enabled: true
  configContent: |
    plugins:
      - name: headlamp_kubevirt
        source: https://artifacthub.io/packages/headlamp/headlamp-kubevirt/headlamp_kubevirt
        version: 0.3.1
    installOptions:
      parallel: true
      maxConcurrent: 3

# Optional: let the main container hot-reload plugins the manager updates,
# without recreating the Pod.
config:
  watchPlugins: true
```

```bash
helm upgrade --install headlamp headlamp/headlamp -f values.yaml
```

Alternatively, keep the plugin list in a standalone [`plugin.yml`](examples/plugin.yml)
and pass it inline:

```bash
helm upgrade --install headlamp headlamp/headlamp \
  --set pluginsManager.enabled=true \
  --set pluginsManager.configContent="$(cat examples/plugin.yml)"
```

Under the hood the sidecar runs `@headlamp-k8s/pluginctl install`, which resolves
the release tarball from the package's ArtifactHub metadata (`archive-url` +
`archive-checksum`), verifies the SHA-256, and extracts it into Headlamp's plugins
directory. Requires Headlamp >= 0.24.0. Pin `version:` to a specific release for
reproducible rollouts.

### Option 3: In-Cluster (Container Mode)

For Headlamp deployed as a Kubernetes service. The plugin is served as an init container that copies the built plugin into a shared volume.

#### Using Helm

If you deploy Headlamp with the [official Helm chart](https://headlamp.dev/docs/latest/installation/in-cluster/), add the plugin as an init container:

```yaml
# values.yaml
initContainers:
  - name: headlamp-kubevirt
    image: ghcr.io/naval-group/headlamp-kubevirt:latest
    command: ['/bin/sh', '-c']
    args:
      - 'cp -r /plugins/kubevirt /headlamp-plugins/'
    volumeMounts:
      - name: headlamp-plugins
        mountPath: /headlamp-plugins

volumeMounts:
  - name: headlamp-plugins
    mountPath: /headlamp/plugins

volumes:
  - name: headlamp-plugins
    emptyDir: {}
```

Then install/upgrade:

```bash
helm repo add headlamp https://headlamp-k8s.github.io/headlamp/
helm upgrade --install headlamp headlamp/headlamp -f values.yaml
```

#### Using kubectl

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: headlamp
spec:
  template:
    spec:
      initContainers:
        - name: headlamp-kubevirt
          image: ghcr.io/naval-group/headlamp-kubevirt:latest
          command: ['/bin/sh', '-c']
          args:
            - 'cp -r /plugins/kubevirt /headlamp-plugins/'
          volumeMounts:
            - name: headlamp-plugins
              mountPath: /headlamp-plugins
      containers:
        - name: headlamp
          image: ghcr.io/headlamp-k8s/headlamp:latest
          args:
            - '-plugins-dir=/headlamp/plugins'
          volumeMounts:
            - name: headlamp-plugins
              mountPath: /headlamp/plugins
      volumes:
        - name: headlamp-plugins
          emptyDir: {}
```

### Option 4: In-Cluster (Image Volume)

For Kubernetes clusters running Headlamp where you'd rather mount the plugin via the
[Kubernetes image volume source](https://kubernetes.io/docs/concepts/storage/volumes/#image)
instead of using an init container. Requires Kubernetes >= 1.35 (on by default) or 1.34
with the `ImageVolume` feature gate enabled, and a container runtime with image volume
support (containerd >= 2.1, CRI-O >= 1.31).

The plugin is published as a file-only image (`FROM scratch`) at
`ghcr.io/naval-group/headlamp-kubevirt-oci`. `main.js` and `package.json` sit at the
image root, so mounting the volume directly under the Headlamp plugins-dir gives you a
ready-to-load plugin sub-directory.

#### Using Helm

```yaml
# values.yaml
volumes:
  - name: kubevirt-plugin
    image:
      reference: ghcr.io/naval-group/headlamp-kubevirt-oci:latest
      pullPolicy: IfNotPresent

volumeMounts:
  - name: kubevirt-plugin
    mountPath: /headlamp/plugins/kubevirt
    readOnly: true
```

#### Using kubectl

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: headlamp
spec:
  template:
    spec:
      containers:
        - name: headlamp
          image: ghcr.io/headlamp-k8s/headlamp:latest
          args:
            - '-plugins-dir=/headlamp/plugins'
          volumeMounts:
            - name: kubevirt-plugin
              mountPath: /headlamp/plugins/kubevirt
              readOnly: true
      volumes:
        - name: kubevirt-plugin
          image:
            reference: ghcr.io/naval-group/headlamp-kubevirt-oci:latest
            pullPolicy: IfNotPresent
```

Compared to the init-container approach, this skips an extra Pod startup step and lets
the kubelet's image cache serve the plugin directly. Pin a specific version tag (e.g.
`:0.3.1`) in production rather than `:latest`.

## Cluster-wide Configuration

Settings that must be the same for every user of a cluster are stored in a ConfigMap
`headlamp-kubevirt-config` in the namespace KubeVirt is installed in (usually `kubevirt`).
Each cluster has its own ConfigMap, so values can differ per cluster. Users with permission to
update the ConfigMap can also edit it from **Settings → General Configuration**.

| Key | Description |
|-----|-------------|
| `multus.namespaceIsolation` | `"true"` when Multus runs with `namespaceIsolation: true`. The VM network dropdown then lists NADs from the VM's namespace plus the `multus.globalNamespaces`, one request per namespace (so it works for users who cannot list NADs cluster-wide, and Headlamp's allowed namespaces do not hide the global namespaces). Default `"false"`: NADs from all namespaces are listed (or, if the user cannot list them cluster-wide, the VM's namespace plus the global namespaces). |
| `multus.globalNamespaces` | Comma-separated namespaces whose NADs VMs in any namespace may use: the Multus `globalNamespaces` setting. |
| `metricsDisabled` | `"true"` hides all plugin metrics on this cluster: the VM metrics section, Overview top consumers, the VM Doctor Metrics and Querier tabs, system health and the metrics endpoint settings. Use it when metrics are provided elsewhere (e.g. Grafana) or not collected. |

The `multus.*` keys mirror the Multus configuration and only change what the form lists; Multus enforces them.
NADs from another namespace are stored on the VM as `namespace/name`.

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: headlamp-kubevirt-config
  namespace: kubevirt
data:
  multus.namespaceIsolation: "true"
  multus.globalNamespaces: "default,networks"
```

Users only need `get` on this one ConfigMap:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: headlamp-kubevirt-config-reader
  namespace: kubevirt
rules:
  - apiGroups: [""]
    resources: ["configmaps"]
    resourceNames: ["headlamp-kubevirt-config"]
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: headlamp-kubevirt-config-reader
  namespace: kubevirt
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: headlamp-kubevirt-config-reader
subjects:
  - apiGroup: rbac.authorization.k8s.io
    kind: Group
    name: system:authenticated
```

## Development

```bash
# Install dependencies
npm install

# Start development server (with hot reload)
npm run start

# Build for production
npm run build

# Run tests
npm run test

# Lint
npm run lint

# Type check
npm run tsc
```

## License

Apache-2.0
