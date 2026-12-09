/**
 * Audio Labs Pro - Models Workspace
 *
 * Local neural model catalogue, SPDX license verification, offline download policy,
 * integrity verification (SHA-256), and hardware acceleration telemetry.
 */

import { useState, useEffect } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Toggle } from '../kit/Toggle';
import {
  acceptModelLicense,
  cancelModelDownload,
  downloadModel,
  getModelCatalogue,
  getHardwareProfile,
  getModelOffline,
  getModelStorageInfo,
  listenModelDownloadComplete,
  listenModelDownloadProgress,
  openModelStorage,
  removeModel,
  setModelOffline,
  verifyModelIntegrity,
} from '../ipc/client';
import type { ModelDownloadProgress, ModelStorageInfo } from '../ipc/types';
import type { HardwareProfile, ModelItem } from '../ipc/types';
import {
  Brain,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from 'lucide-react';

export function ModelsWorkspace() {
  const [models, setModels] = useState<ModelItem[]>([]);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [offlineOnly, setOfflineOnly] = useState<boolean>(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [progressById, setProgressById] = useState<Record<string, ModelDownloadProgress>>({});
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [storageInfo, setStorageInfo] = useState<ModelStorageInfo | null>(null);

  useEffect(() => {
    getModelCatalogue().then(setModels).catch(() => setVerifyMessage('Could not load the model catalogue.'));
    getModelOffline().then(setOfflineOnly).catch(() => setVerifyMessage('Could not load the offline setting.'));
    getHardwareProfile().then(setHardware).catch(() => setVerifyMessage('Could not probe hardware.'));
    getModelStorageInfo().then(setStorageInfo).catch(() => {});
  }, []);

  useEffect(() => {
    let unlistenProgress: (() => void) | undefined;
    let unlistenComplete: (() => void) | undefined;
    let cancelled = false;
    listenModelDownloadProgress((progress) => {
      setProgressById((prev) => ({ ...prev, [progress.model_id]: progress }));
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenProgress = fn;
      })
      .catch(() => {});
    listenModelDownloadComplete((done) => {
      setProgressById((prev) => {
        const next = { ...prev };
        delete next[done.model_id];
        return next;
      });
      setVerifyMessage(
        done.ok
          ? `${done.model_id}: download complete.`
          : `Download failed for ${done.model_id}: ${done.error ?? 'unknown error'}`,
      );
      getModelCatalogue().then(setModels).catch(() => {});
      getModelStorageInfo().then(setStorageInfo).catch(() => {});
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenComplete = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlistenProgress?.();
      unlistenComplete?.();
    };
  }, []);

  const handleAcceptLicense = async (id: string) => {
    try {
      await acceptModelLicense(id);
      const fresh = await getModelCatalogue();
      setModels(fresh);
      setVerifyMessage('License accepted.');
    } catch (error) {
      setVerifyMessage(`Could not accept license: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleDownload = async (id: string) => {
    setVerifyMessage(null);
    try {
      await downloadModel(id);
    } catch (error) {
      setVerifyMessage(`Download failed to start: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleRemove = async (id: string) => {
    setRemovingId(id);
    try {
      const freed = await removeModel(id);
      setConfirmRemoveId(null);
      setVerifyMessage(`Removed model (${(freed / 1048576).toFixed(1)} MB freed).`);
      const fresh = await getModelCatalogue();
      setModels(fresh);
      getModelStorageInfo().then(setStorageInfo).catch(() => {});
    } catch (error) {
      setVerifyMessage(`Remove failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setRemovingId(null);
    }
  };

  const handleVerify = async (id: string) => {
    setVerifyingId(id);
    setVerifyMessage(null);
    try {
      const updated = await verifyModelIntegrity(id);
      setModels((prev) => prev.map((m) => (m.id === id ? updated : m)));
      setVerifyMessage(`${updated.name}: ${updated.status}`);
    } catch (error) {
      setVerifyMessage(`Verify failed for ${id}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Workspace Header */}
      <div>
        <h2 className="text-[20px] font-semibold leading-7 text-fg flex items-center gap-2">
          <Brain className="w-4 h-4 text-[var(--color-fg-muted)]" />
          Neural Models & Hardware Engine
        </h2>
        <p className="text-xs text-[var(--color-fg-muted)] mt-1">
          Manage local AI speech models, offline verification, SPDX licenses, and on-device hardware accelerators.
        </p>
      </div>

      {verifyMessage && (
        <div className="p-3 rounded-lg bg-[var(--color-surface-2)] border border-[var(--color-border-strong)] text-xs font-mono text-[var(--color-fg-muted)]">
          {verifyMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Model Catalogue (2 cols) */}
        <div className="lg:col-span-2 space-y-4">
          <Card title="Local Model Catalogue" subtitle="Installed neural weights with SPDX license attribution">
            <div className="space-y-3">
              {models.map((model) => (
                <div
                  key={model.id}
                  className="p-4 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[var(--text)] text-sm">{model.name}</span>
                      {model.is_builtin && (
                        <span className="px-1.5 py-0.5 rounded bg-primary-tint text-primary-text border border-border-strong font-mono text-[12px]">
                          Built-in
                        </span>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[12px] font-medium border ${
                        model.status === 'verified'
                          ? 'bg-chip-sky text-sky-text border-border-strong'
                          : model.status === 'installed'
                          ? 'bg-primary-tint text-primary-text border-border-strong'
                          : 'bg-surface-2 text-amber border-amber'
                      }`}
                    >
                      {model.status.toUpperCase()}
                    </span>
                  </div>

                  <p className="text-[var(--color-fg-muted)] text-xs">{model.description}</p>

                  {!model.is_builtin && !model.license_accepted && (
                    <p className="text-[12px] text-[var(--color-fg-muted)]">
                      License ({model.spdx}): {model.license_terms} Accept it before downloading.
                    </p>
                  )}

                  {progressById[model.id] && (
                    <div className="space-y-1" aria-label={`Downloading ${model.name}`}>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-track)]">
                        <div
                          className="h-full rounded-full bg-primary transition-[width] duration-300"
                          style={{
                            width: `${progressById[model.id].overall_total > 0 ? Math.min(100, (progressById[model.id].overall_done / progressById[model.id].overall_total) * 100) : 0}%`,
                          }}
                        />
                      </div>
                      <p className="font-mono text-[12px] text-[var(--color-fg-muted)]">
                        {progressById[model.id].file_name} · {(progressById[model.id].overall_done / 1048576).toFixed(1)} / {(progressById[model.id].overall_total / 1048576).toFixed(1)} MB
                      </p>
                    </div>
                  )}

                  <div className="pt-2 border-t border-[var(--color-border)] flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-[var(--color-fg-muted)]">
                    <div className="flex items-center gap-3">
                      <span>Size: {model.size_mb} MB</span>
                      <span>License: {model.spdx}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {model.is_builtin ? (
                        <span className="text-[12px] text-[var(--color-fg-muted)]">Built in — nothing to download</span>
                      ) : (
                        <>
                          {!model.license_accepted && (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => handleAcceptLicense(model.id)}
                            >
                              Accept license
                            </Button>
                          )}
                          {model.status === 'not_installed' || model.status === 'corrupt' ? (
                            <Button
                              variant="primary"
                              size="xs"
                              disabled={!model.license_accepted || offlineOnly || progressById[model.id] !== undefined}
                              title={
                                offlineOnly
                                  ? 'Offline mode is on — downloads are disabled'
                                  : !model.license_accepted
                                    ? 'Accept the license first'
                                    : 'Download this model'
                              }
                              onClick={() => handleDownload(model.id)}
                              leftIcon={<Download className="w-4 h-4" />}
                            >
                              {model.status === 'corrupt' ? 'Re-download' : 'Download'}
                            </Button>
                          ) : progressById[model.id] !== undefined || model.status === 'downloading' ? (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => cancelModelDownload(model.id).catch(() => {})}
                              leftIcon={<X className="w-4 h-4" />}
                            >
                              Cancel
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => handleVerify(model.id)}
                                disabled={verifyingId === model.id}
                                leftIcon={
                                  verifyingId === model.id ? (
                                    <RefreshCw className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4 text-[var(--color-fg-muted)]" />
                                  )
                                }
                              >
                                {verifyingId === model.id ? 'Checking SHA-256...' : 'Verify Hash'}
                              </Button>
                              {confirmRemoveId === model.id ? (
                                <Button
                                  variant="danger"
                                  size="xs"
                                  disabled={removingId === model.id}
                                  onClick={() => handleRemove(model.id)}
                                  leftIcon={<Trash2 className="w-4 h-4" />}
                                >
                                  {removingId === model.id ? 'Removing…' : `Confirm remove (${model.size_mb} MB)`}
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => setConfirmRemoveId(model.id)}
                                  leftIcon={<Trash2 className="w-4 h-4" />}
                                >
                                  Remove
                                </Button>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Policy & Hardware Telemetry (1 col) */}
        <div className="space-y-6">
          {/* Download & Offline Policy */}
          <Card title="Download Policy" subtitle="Network boundary constraints">
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between py-1">
                <div>
                  <div className="font-medium text-[var(--color-fg)]">Offline Enforcement</div>
                  <div className="text-[var(--color-fg-muted)] text-[12px]">Strictly zero outbound web traffic</div>
                </div>
                <Toggle
                  checked={offlineOnly}
                  onChange={(next) => {
                    setOfflineOnly(next);
                    setModelOffline(next).catch(() => {
                      setOfflineOnly(!next);
                      setVerifyMessage('Could not save the offline setting.');
                    });
                  }}
                  label=""
                />
              </div>

              <div className="p-3 rounded-lg bg-[var(--color-bg)] border border-[var(--color-border)] space-y-2">
                <div className="flex items-center gap-1.5 text-[var(--color-fg-muted)] font-medium">
                  <Shield className="w-4 h-4 text-[var(--color-fg-muted)]" />
                  <span>Integrity Safeguards</span>
                </div>
                <p className="text-[var(--color-fg-muted)] text-[12px] leading-relaxed">
                  Downloads start only from an explicit click after the size and license are shown, verify SHA-256 on completion, and resume from partial files. Offline mode blocks them in the backend.
                </p>
              </div>
            </div>
          </Card>

          {/* Storage */}
          <Card title="Model Storage" subtitle="Where downloaded weights live">
            <div className="space-y-3 text-[13px]">
              <p className="break-all font-mono text-[12px] text-[var(--color-fg-muted)]">
                {storageInfo?.path ?? '—'}
              </p>
              <p className="text-[var(--color-fg-muted)]">
                {storageInfo?.free_gb != null
                  ? `${storageInfo.free_gb} GB free${storageInfo.total_gb != null ? ` of ${storageInfo.total_gb} GB` : ''}`
                  : 'Free space unavailable'}
              </p>
              <Button
                variant="secondary"
                size="xs"
                disabled={!storageInfo?.path}
                onClick={() =>
                  openModelStorage().catch((error) =>
                    setVerifyMessage(error instanceof Error ? error.message : String(error)),
                  )
                }
                leftIcon={<FolderOpen className="w-4 h-4" />}
              >
                Open folder
              </Button>
            </div>
          </Card>

          {/* Hardware Accelerators */}
          <Card title="Hardware Telemetry" subtitle="Probed host compute and memory profile">
            <div className="space-y-3 text-xs font-mono">
              <div className="flex items-center justify-between">
                <span className="text-[var(--color-fg-muted)] flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-[var(--color-accent)]" />
                  CPU Cores:
                </span>
                <span className="text-[var(--color-fg)]">
                  {hardware ? `${hardware.cpu_cores} logical threads` : 'Probing...'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--color-fg-muted)] flex items-center gap-1.5">
                  <HardDrive className="w-4 h-4 text-[var(--color-fg-muted)]" />
                  System RAM:
                </span>
                <span className="text-[var(--color-fg)]">
                  {hardware ? `${hardware.available_ram_gb} / ${hardware.total_ram_gb} GB free` : 'Probing...'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--color-fg-muted)] flex items-center gap-1.5">
                  <Download className="w-4 h-4 text-[var(--color-fg-muted)]" />
                  Recommended Tier:
                </span>
                <span className="text-[var(--color-fg)] font-medium">
                  {hardware?.recommended_tier ?? '—'}
                </span>
              </div>
              {hardware?.gpu_description && (
                <div className="pt-2 border-t border-[var(--color-border)] text-[12px] text-[var(--color-fg-muted)] truncate" title={hardware.gpu_description}>
                  GPU: {hardware.gpu_description}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
