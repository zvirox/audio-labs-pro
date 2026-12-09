/**
 * Audio Labs Pro - Settings Workspace
 *
 * Subtab ids owned by `App.tsx`:
 * - `audio_dev`: Output / capture endpoints, test transport and delivery presets
 * - `models_cat`: Model catalogue (`ModelsWorkspace`)
 * - `mcp_agents`: MCP attach host, permission tiers and the activity audit log
 * - `appearance`: Theme, reduce-motion, storage directories, layout recovery
 * - `shortcuts`: Keybinding table and quick cheatsheet
 *
 * ALSA plug/null pseudo-devices are hidden by default (DESIGN.md §4.3 / Part 6)
 * and the endpoint counts shown are the real, filtered device-list lengths.
 */

import { useState, useEffect } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Toggle } from '../kit/Toggle';
import { SHORTCUT_GROUPS } from '../components/ShortcutsModal';
import {
  getAudioDevices,
  getDisplayReport,
  getProjectSummary,
  getAiStatus,
  toggleAiControl,
  setAiPermissionTier,
  undoAiChange,
  getAiActivityLog,
  respondAiApproval,
  onAiActivityEvent,
  onAiClientApproval,
  playTransport,
  stopTransport,
} from '../ipc/client';
import type {
  AudioDevice,
  DisplayReport,
  ProjectSummary,
  AiControlStatus,
  AiActivityEntry,
  PermissionTier,
} from '../ipc/types';
import {
  Sliders,
  Volume2,
  FileCheck,
  ShieldCheck,
  Copy,
  Check,
  RotateCcw,
  Terminal,
  AlertCircle,
  Monitor,
  Keyboard,
  LayoutGrid,
} from 'lucide-react';

export interface SettingsWorkspaceProps {
  subtab?: string;
  theme: 'dark' | 'light';
  onToggleTheme?: () => void;
  reduceMotion: boolean;
  onToggleReduceMotion: () => void;
  onResetLayout?: () => void;
  onOpenShortcuts?: () => void;
}

/** Minimum size anywhere is 12px (DESIGN.md §4.1). */
const CAPTION = 'text-[12px]';
const BODY = 'text-[13px]';
const FIELD_CLASS =
  'w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-fg focus:border-primary focus:outline-none';

/**
 * ALSA plug / null pseudo endpoints carry no playable audio and are hidden by
 * default; the "Show all devices" toggle reveals them again.
 */
const PSEUDO_DEVICE_PATTERN = /(discard|null|plug)/i;

function isPseudoDevice(device: AudioDevice): boolean {
  return PSEUDO_DEVICE_PATTERN.test(device.name);
}

const PAGE_META: Record<string, { title: string; desc: string }> = {
  audio_dev: { title: 'Audio Devices', desc: 'Pick output, capture and delivery targets.' },
  mcp_agents: { title: 'AI Control', desc: 'Attach host, tiers and audit trail.' },
  appearance: { title: 'Appearance', desc: 'Theme, motion, storage and layout recovery.' },
  shortcuts: { title: 'Shortcuts', desc: 'Global navigation, transport and editing keys.' },
};

export function SettingsWorkspace({
  subtab = 'audio_dev',
  theme,
  onToggleTheme,
  reduceMotion,
  onToggleReduceMotion,
  onResetLayout,
  onOpenShortcuts,
}: SettingsWorkspaceProps) {
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [display, setDisplay] = useState<DisplayReport | null>(null);
  const [summary, setSummary] = useState<ProjectSummary | null>(null);
  const [selectedOutput, setSelectedOutput] = useState<string>('');
  const [selectedInput, setSelectedInput] = useState<string>('');
  const [showAllDevices, setShowAllDevices] = useState<boolean>(false);
  const [testToneActive, setTestToneActive] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  const [shortcutFilter, setShortcutFilter] = useState<string>('');

  // AI & MCP Attach State
  const [aiStatus, setAiStatus] = useState<AiControlStatus | null>(null);
  const [activityLogs, setActivityLogs] = useState<AiActivityEntry[]>([]);
  const [copiedToken, setCopiedToken] = useState<boolean>(false);
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<string | null>(null);

  useEffect(() => {
    getAudioDevices()
      .then((devs) => {
        setDevices(devs);
        // Default to the first real endpoint, never an ALSA plug/null device.
        const realOutputs = devs.filter((d) => d.direction === 'output' && !isPseudoDevice(d));
        const realInputs = devs.filter((d) => d.direction === 'input' && !isPseudoDevice(d));
        const defaultOut =
          realOutputs.find((d) => d.is_default) ?? realOutputs[0];
        const defaultIn = realInputs.find((d) => d.is_default) ?? realInputs[0];
        if (defaultOut) setSelectedOutput(defaultOut.name);
        if (defaultIn) setSelectedInput(defaultIn.name);
      })
      .catch(() => setLoadNotice('Could not load audio devices.'));

    getDisplayReport()
      .then(setDisplay)
      .catch(() => setLoadNotice('Could not load display info.'));
    getProjectSummary()
      .then(setSummary)
      .catch(() => setLoadNotice('Could not load the project summary.'));
    getAiStatus()
      .then(setAiStatus)
      .catch(() => setLoadNotice('Could not load AI control status.'));
    getAiActivityLog()
      .then(setActivityLogs)
      .catch(() => setLoadNotice('Could not load the activity log.'));

    const unlistenActivity = onAiActivityEvent((entry) => {
      setActivityLogs((prev) => [entry, ...prev.slice(0, 19)]);
      getAiStatus().then(setAiStatus);
      getProjectSummary().then(setSummary);
    });

    const unlistenApproval = onAiClientApproval((payload) => {
      setPendingApproval(payload.clientId);
    });

    return () => {
      unlistenActivity.then((fn) => fn());
      unlistenApproval.then((fn) => fn());
    };
  }, []);

  const handleTestPlayback = async () => {
    if (testToneActive) {
      await stopTransport().catch(() =>
        setLoadNotice('Could not stop the test tone.'),
      );
      setTestToneActive(false);
    } else {
      setTestToneActive(true);
      await playTransport().catch(() =>
        setLoadNotice('Could not play the test tone.'),
      );
      setTimeout(async () => {
        await stopTransport().catch(() =>
          setLoadNotice('Could not stop the test tone.'),
        );
        setTestToneActive(false);
      }, 900);
    }
  };

  const handleExportPreset = (preset: string, lufs: number) => {
    setExportNotice(`${preset} · ${lufs} LUFS target`);
  };

  const handleToggleAi = async () => {
    try {
      const updated = await toggleAiControl();
      setAiStatus(updated);
      setActivityLogs(await getAiActivityLog());
    } catch (err) {
      console.error('Failed to toggle AI control:', err);
    }
  };

  const handleTierChange = async (tier: PermissionTier) => {
    try {
      const updated = await setAiPermissionTier(tier);
      setAiStatus(updated);
      setActivityLogs(await getAiActivityLog());
    } catch (err) {
      console.error('Failed to set AI tier:', err);
    }
  };

  const handleCopyToken = () => {
    if (!aiStatus?.token) return;
    navigator.clipboard.writeText(aiStatus.token);
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  };

  const handleCopyCommand = () => {
    if (!aiStatus?.token) return;
    const cmd = `ALP_CONTROL_TOKEN='${aiStatus.token}' alp-mcp --attach`;
    navigator.clipboard.writeText(cmd);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  };

  const handleUndoAi = async () => {
    try {
      await undoAiChange();
      setSummary(await getProjectSummary());
      setUndoNotice('Rolled back last edit');
    } catch (err) {
      setUndoNotice(`Undo failed: ${err}`);
    }
  };

  const handleApproval = async (decision: 'session' | 'always' | 'deny') => {
    if (!pendingApproval) return;
    await respondAiApproval(pendingApproval, decision, decision === 'always');
    setPendingApproval(null);
    getAiStatus().then(setAiStatus);
    getAiActivityLog().then(setActivityLogs);
  };

  const outputs = devices.filter((d) => d.direction === 'output');
  const inputs = devices.filter((d) => d.direction === 'input');
  const visibleOutputs = showAllDevices ? outputs : outputs.filter((d) => !isPseudoDevice(d));
  const visibleInputs = showAllDevices ? inputs : inputs.filter((d) => !isPseudoDevice(d));
  const visibleEndpointCount = visibleOutputs.length + visibleInputs.length;

  const activeMeta = PAGE_META[subtab] ?? PAGE_META.audio_dev;

  const filteredGroups = SHORTCUT_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        !shortcutFilter.trim() ||
        item.desc.toLowerCase().includes(shortcutFilter.toLowerCase()) ||
        item.keys.toLowerCase().includes(shortcutFilter.toLowerCase())
    ),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded bg-tile-primary text-primary-text">
          {subtab === 'appearance' ? (
            <Monitor className="h-4 w-4" aria-hidden="true" />
          ) : subtab === 'shortcuts' ? (
            <Keyboard className="h-4 w-4" aria-hidden="true" />
          ) : subtab === 'mcp_agents' ? (
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Sliders className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
        <div>
          <h1 className="text-[20px] font-semibold leading-7 text-fg">{activeMeta.title}</h1>
          <p className={`mt-1 text-muted ${BODY}`}>{activeMeta.desc}</p>
        </div>
      </header>

      {loadNotice && (
        <p className="text-[13px] leading-5 text-red-text" role="alert">
          {loadNotice}
        </p>
      )}

      {/* Subtab 1: Audio Devices */}
      {subtab === 'audio_dev' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <Card
              title="Audio Hardware"
              subtitle={`${visibleEndpointCount} endpoint(s) shown`}
            >
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="settings-output-device"
                    className={`mb-1.5 block font-medium text-muted ${CAPTION}`}
                  >
                    Output device
                  </label>
                  <select
                    id="settings-output-device"
                    value={selectedOutput}
                    onChange={(e) => setSelectedOutput(e.target.value)}
                    className={FIELD_CLASS}
                  >
                    {visibleOutputs.length === 0 && (
                      <option value="">No output endpoints found</option>
                    )}
                    {visibleOutputs.map((dev) => (
                      <option key={`out-${dev.name}`} value={dev.name}>
                        {dev.name} ({dev.channels}ch · {dev.sample_rate / 1000}kHz ·{' '}
                        {dev.sample_format})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="settings-input-device"
                    className={`mb-1.5 block font-medium text-muted ${CAPTION}`}
                  >
                    Capture device
                  </label>
                  <select
                    id="settings-input-device"
                    value={selectedInput}
                    onChange={(e) => setSelectedInput(e.target.value)}
                    className={FIELD_CLASS}
                  >
                    {visibleInputs.length === 0 && (
                      <option value="">No capture endpoints found</option>
                    )}
                    {visibleInputs.map((dev) => (
                      <option key={`in-${dev.name}`} value={dev.name}>
                        {dev.name} ({dev.channels}ch · {dev.sample_rate / 1000}kHz ·{' '}
                        {dev.sample_format})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                  <span className={`text-fg ${BODY}`}>Show all devices</span>
                  <Toggle
                    checked={showAllDevices}
                    onChange={setShowAllDevices}
                    label=""
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  <span className={`font-mono text-muted ${CAPTION}`}>
                    Session rate: {summary ? `${summary.sample_rate} Hz` : '—'}
                  </span>
                  <Button
                    variant={testToneActive ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={handleTestPlayback}
                    leftIcon={<Volume2 className="h-4 w-4" aria-hidden="true" />}
                  >
                    {testToneActive ? 'Testing...' : 'Test output'}
                  </Button>
                </div>
              </div>
            </Card>
          </div>

          <div className="lg:col-span-5">
            <Card title="Delivery Presets" subtitle="Loudness-calibrated export targets">
              <div className="space-y-3">
                <div className="flex flex-col gap-2">
                  {[
                    { name: 'Podcast Stereo', lufs: -16 },
                    { name: 'Audiobook ACX', lufs: -20 },
                    { name: 'Broadcast Voice-over', lufs: -24 },
                  ].map((preset) => (
                    <Button
                      key={preset.name}
                      variant="secondary"
                      size="sm"
                      onClick={() => handleExportPreset(preset.name, preset.lufs)}
                      leftIcon={
                        <FileCheck className="h-4 w-4 text-primary-text" aria-hidden="true" />
                      }
                    >
                      {preset.name} ({preset.lufs} LUFS)
                    </Button>
                  ))}
                </div>
                {exportNotice && (
                  <div
                    className={`rounded-lg border border-border-strong bg-primary-tint p-2.5 font-mono text-primary-text ${CAPTION}`}
                  >
                    {exportNotice}
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Subtab 2: MCP Agents & Tiers */}
      {subtab === 'mcp_agents' && (
        <div className="space-y-6">
          {pendingApproval && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber bg-surface-2 p-4">
              <div className="flex items-center gap-3">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
                <div>
                  <div className={`font-medium text-fg ${BODY}`}>
                    Connection request: <span className="font-mono text-primary-text">"{pendingApproval}"</span>
                  </div>
                  <div className={`text-muted ${CAPTION}`}>
                    A local agent authenticated with your session token.
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => handleApproval('deny')}>Deny</Button>
                <Button variant="secondary" size="sm" onClick={() => handleApproval('session')}>Approve session</Button>
                <Button variant="primary" size="sm" onClick={() => handleApproval('always')}>Always approve</Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title="Attach Host" subtitle="UNIX socket control server">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 p-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`h-2.5 w-2.5 rounded-full ${
                        aiStatus?.enabled ? 'bg-sky' : 'bg-faint'
                      }`}
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`font-medium text-fg ${BODY}`}>Attach host</span>
                        <span
                          className={`rounded border font-mono font-medium ${CAPTION} ${
                            aiStatus?.enabled
                              ? 'border-border-strong bg-chip-sky text-sky-text'
                              : 'border-border bg-surface text-muted'
                          }`}
                        >
                          {aiStatus?.enabled ? 'ACTIVE' : 'STANDBY'}
                        </span>
                      </div>
                      <div className={`mt-0.5 max-w-xs truncate font-mono text-muted ${CAPTION}`}>
                        {aiStatus?.enabled
                          ? aiStatus.socket_path || 'Unix socket bound'
                          : 'Unix socket standby'}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant={aiStatus?.enabled ? 'danger' : 'secondary'}
                    size="sm"
                    onClick={handleToggleAi}
                  >
                    {aiStatus?.enabled ? 'Stop' : 'Allow'}
                  </Button>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-3">
                    <label className={`font-medium text-muted ${CAPTION}`}>Permission tier</label>
                    <span className={`text-muted ${CAPTION}`}>Applies to every tool call</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['observe', 'edit', 'export'] as const).map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => handleTierChange(tier)}
                        className={`cursor-pointer rounded-md border px-3 py-2 text-center font-medium capitalize transition-colors ${CAPTION} ${
                          aiStatus?.tier === tier
                            ? 'border-border-strong bg-primary-tint text-primary-text'
                            : 'border-border bg-surface text-muted hover:text-fg'
                        }`}
                      >
                        {tier}
                      </button>
                    ))}
                  </div>
                </div>

                {aiStatus?.enabled && (
                  <div
                    className={`space-y-2 rounded-lg border border-border bg-surface-2 p-3 font-mono ${CAPTION}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted">Session token</span>
                      <div className="flex items-center gap-1.5">
                        <span className="max-w-[140px] truncate text-muted">
                          {aiStatus.token ? `${aiStatus.token.slice(0, 16)}...` : 'None'}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyToken}
                          aria-label="Copy session token"
                          className="cursor-pointer rounded p-1 text-muted hover:bg-hover hover:text-fg"
                        >
                          {copiedToken ? (
                            <Check className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Copy className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-border pt-1">
                      <span className="text-muted">CLI attach</span>
                      <button
                        type="button"
                        onClick={handleCopyCommand}
                        className="flex cursor-pointer items-center gap-1 text-primary-text underline hover:text-fg"
                      >
                        <Terminal className="h-4 w-4" aria-hidden="true" />
                        <span>{copiedCmd ? 'Copied' : 'Copy command'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleUndoAi}
                    leftIcon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                  >
                    Undo edit
                  </Button>
                  {undoNotice && (
                    <span className={`font-mono text-primary-text ${CAPTION}`}>{undoNotice}</span>
                  )}
                </div>
              </div>
            </Card>

            <Card title="Activity Log" subtitle="Recent tool dispatches and commits">
              <div className="space-y-2">
                {activityLogs.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 p-6 text-center">
                    <p className={`text-muted ${BODY}`}>No agent activity recorded yet.</p>
                    {onOpenShortcuts && (
                      <Button variant="secondary" size="sm" onClick={onOpenShortcuts}>
                        View shortcuts
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
                    {activityLogs.map((log, idx) => (
                      <div
                        key={`${log.timestamp}-${idx}`}
                        className={`flex items-center justify-between gap-3 rounded border border-border bg-surface-2 p-2 font-mono ${CAPTION}`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="text-muted">{log.timestamp}</span>
                          <span className="font-medium text-primary-text">{log.client_id}</span>
                          <span className="text-muted">›</span>
                          <span className="truncate font-medium text-fg">{log.operation}</span>
                        </div>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 font-medium ${CAPTION} ${
                            log.committed
                              ? 'border-border-strong bg-chip-sky text-sky-text'
                              : log.outcome.startsWith('refused')
                              ? 'border-red bg-chip-red text-red-text'
                              : 'border-border bg-surface-2 text-muted'
                          }`}
                        >
                          {log.outcome}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Subtab 3: Appearance */}
      {subtab === 'appearance' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Window & Motion" subtitle="Theme, motion and surface policy">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className={`font-medium text-fg ${BODY}`}>Interface theme</div>
                  <div className={`text-muted ${CAPTION}`}>Persisted in this browser</div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded border border-border bg-surface-2 px-2.5 py-1 font-medium text-fg ${CAPTION}`}
                  >
                    {theme === 'dark' ? 'Dark' : 'Light'}
                  </span>
                  {onToggleTheme && (
                    <Button variant="secondary" size="xs" onClick={onToggleTheme}>
                      Toggle
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                <div>
                  <div className={`font-medium text-fg ${BODY}`}>Reduce motion</div>
                  <div className={`text-muted ${CAPTION}`}>Disables UI transitions</div>
                </div>
                <Toggle checked={reduceMotion} onChange={onToggleReduceMotion} label="" />
              </div>

              <div
                className={`space-y-1.5 rounded-lg border border-border bg-surface-2 p-3 font-mono ${CAPTION}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted">Desktop session</span>
                  <span className="font-medium text-primary-text">
                    {display?.desktop || '—'} ({display?.session || '—'})
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted">Surface policy</span>
                  <span className="font-medium text-fg">Opaque solid matte</span>
                </div>
                <div className={`pt-1 text-muted ${CAPTION}`}>
                  {display?.detail || 'Opaque solid Linear window surface.'}
                </div>
              </div>
            </div>
          </Card>

          <Card title="Storage & Recovery" subtitle="Project paths and layout reset">
            <div className={`space-y-3 font-mono ${BODY}`}>
              <div>
                <span className={`block text-muted ${CAPTION}`}>Active project</span>
                <span className="text-fg">
                  {summary?.name || '—'} (Revision {summary?.revision ?? '—'})
                </span>
              </div>
              <div>
                <span className={`block text-muted ${CAPTION}`}>Projects & sample blocks</span>
                <span className="break-all text-muted">
                  ~/.local/share/audio-labs-pro/projects/
                </span>
              </div>
              <div>
                <span className={`block text-muted ${CAPTION}`}>Model cache</span>
                <span className="break-all text-muted">~/.local/share/alp/models/</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <span className={`text-muted ${CAPTION}`}>Autosave active (750ms)</span>
                {onResetLayout && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={onResetLayout}
                    leftIcon={<LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Reset panels
                  </Button>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Subtab 4: Shortcuts */}
      {subtab === 'shortcuts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={shortcutFilter}
              onChange={(e) => setShortcutFilter(e.target.value)}
              placeholder="Filter keybindings by action or key"
              className={`max-w-md px-3 py-2 ${FIELD_CLASS}`}
            />
            {onOpenShortcuts && (
              <Button
                variant="secondary"
                size="sm"
                onClick={onOpenShortcuts}
                leftIcon={<Keyboard className="h-4 w-4" aria-hidden="true" />}
              >
                Cheatsheet
              </Button>
            )}
          </div>

          {filteredGroups.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-6 text-center">
              <p className={`text-muted ${BODY}`}>No keybindings match that filter.</p>
              <Button variant="secondary" size="sm" onClick={() => setShortcutFilter('')}>
                Clear filter
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {filteredGroups.map((group) => (
                <Card
                  key={group.title}
                  title={group.title}
                  subtitle={`${group.items.length} keybinding(s)`}
                >
                  <div className="space-y-2">
                    {group.items.map((item) => (
                      <div
                        key={item.keys}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 p-2.5"
                      >
                        <span className={`text-fg ${BODY}`}>{item.desc}</span>
                        <kbd
                          className={`shrink-0 rounded border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-primary-text ${CAPTION}`}
                        >
                          {item.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}