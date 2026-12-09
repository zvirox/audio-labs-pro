import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Activity,
  Cpu,
  FolderOpen,
  Mic,
  Play,
  Info,
  DownloadCloud,
  Sparkles,
} from 'lucide-react';

import { PrimaryRail, WORKSPACE_LIST, WORKSPACE_SUBTABS, DASHBOARD_ITEM } from './layout/PrimaryRail';
import { SubtabTopBar } from './layout/SubtabTopBar';
import { InspectorDrawer } from './layout/InspectorDrawer';
import { DockedPlayer } from './layout/DockedPlayer';
import {
  clampPanels,
  tidyPanels,
  hasOverlap,
  estimateCanvasBounds,
  type CanvasBounds,
} from './layout/panelLayout';
import { PanelContainer } from './panels/PanelContainer';
import { PageShell } from './layout/PageShell';
import { TimelineWaveformPanel } from './panels/TimelineWaveformPanel';
import { CommandPalette } from './components/CommandPalette';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TitleBar } from './components/linear/TitleBar';
import { Breadcrumb } from './components/linear/Breadcrumb';
import { toggleLinearTheme, useLinearTheme } from './components/linear/ThemeToggle';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useTransport } from './hooks/useTransport';

import { Button } from './kit/Button';
import { Slider } from './kit/Slider';
import { Meter } from './kit/Meter';

import {
  SettingsWorkspace,
  ModelsWorkspace,
  VoicesWorkspace,
  GenerateWorkspace,
  EffectsWorkspace,
  CapturesWorkspace,
  StoriesWorkspace,
  MultitrackWorkspace,
  DashboardWorkspace,
  DubbingWorkspace,
  SystemHealthWorkspace,
} from './workspaces';

import {
  getProjectSummary,
  getWorkspaceState,
  saveWorkspaceState,
  resetWorkspaceLayout,
  listenSessionRevision,
  isTauriEnvironment,
  projectNew,
  projectOpen,
  projectSave,
  projectSaveAs,
} from './ipc/client';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type {
  ProjectSummary,
  WorkspaceState,
  PanelState,
  PanelKind,
} from './ipc/types';


export default function App() {
  const [activeWorkspace, setActiveWorkspace] = useState('dashboard');
  const [activeSubtab, setActiveSubtab] = useState('cloning');
  const [viewMode, setViewMode] = useState<'workspace' | 'panels'>('workspace');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useLinearTheme();
  const [reduceMotion, setReduceMotion] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);

  const [projectSummary, setProjectSummary] = useState<ProjectSummary | null>(null);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [canvasBounds, setCanvasBounds] = useState<CanvasBounds>({ width: 0, height: 0 });
  const isNative = isTauriEnvironment();
  const transport = useTransport();

  // Measure the floating-panel canvas so panels can be clamped on-screen.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () =>
      setCanvasBounds({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode]);

  // Panels actually rendered: clamped inside the measured canvas. If clamping
  // (e.g. after a window resize) would stack panels, re-tidy to a clean grid;
  // deliberate user-created overlap is preserved.
  const displayPanels = useMemo(() => {
    const source = workspaceState?.panels ?? [];
    const clamped = clampPanels(source, canvasBounds);
    if (canvasBounds.width > 0 && hasOverlap(clamped)) {
      return tidyPanels(clamped, canvasBounds);
    }
    return clamped;
  }, [workspaceState, canvasBounds]);

  // Active workspace metadata
  const currentWsObj =
    activeWorkspace === 'dashboard'
      ? DASHBOARD_ITEM
      : WORKSPACE_LIST.find((w) => w.id === activeWorkspace) || WORKSPACE_LIST[0];
  // Accent is a single token from tokens.css; no per-workspace hue switching.
  useEffect(() => {
    const root = document.documentElement;
    if (reduceMotion) {
      root.classList.add('reduce-motion');
    } else {
      root.classList.remove('reduce-motion');
    }
  }, [reduceMotion]);

  // Apply theme & reduce-motion to root
  useEffect(() => {
    fetchInitialState();

    let unlisten: (() => void) | undefined;
    listenSessionRevision((payload) => {
      setProjectSummary((prev) =>
        prev
          ? { ...prev, revision: payload.revision, is_dirty: payload.is_dirty }
          : null
      );
      getProjectSummary().then(setProjectSummary).catch(console.error);
    }).then((cleanup) => {
      unlisten = cleanup;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  async function fetchInitialState() {
    setIsLoading(true);
    try {
      const [summary, ws] = await Promise.all([
        getProjectSummary(),
        getWorkspaceState(),
      ]);
      setProjectSummary(summary);
      const bounds = estimateCanvasBounds();
      const panels = hasOverlap(ws.panels)
        ? tidyPanels(ws.panels, bounds)
        : clampPanels(ws.panels, bounds);
      setWorkspaceState({ ...ws, panels });
      if (!localStorage.getItem('ui-theme') && (ws.theme === 'light' || ws.theme === 'dark')) {
        setTheme(ws.theme as 'dark' | 'light');
      }
      setReduceMotion(ws.reduce_motion);
    } catch (err) {
      console.error('Failed to load initial state:', err);
    } finally {
      setIsLoading(false);
    }
  }

  // Handle workspace change (always enter dedicated workspace + subtabs cleanly)
  const handleSelectWorkspace = useCallback((id: string) => {
    setActiveWorkspace(id);
    const subtabs = WORKSPACE_SUBTABS[id];
    if (subtabs && subtabs.length > 0) {
      setActiveSubtab(subtabs[0].id);
    }
    setViewMode('workspace');
  }, []);

  // Handle a dashboard feature card: enter a specific workspace subtab.
  const handleSelectFeature = useCallback((id: string, subtab?: string) => {
    handleSelectWorkspace(id);
    if (subtab) {
      setActiveSubtab(subtab);
    }
  }, [handleSelectWorkspace]);

  // Update a single panel's geometry/state and persist
  const handleUpdatePanel = useCallback(
    (updated: PanelState) => {
      setWorkspaceState((prev) => {
        if (!prev) return null;
        const nextPanels = prev.panels.map((p) =>
          p.kind === updated.kind ? updated : p
        );
        const nextState = { ...prev, panels: nextPanels };
        saveWorkspaceState(nextState).catch(console.error);
        return nextState;
      });
    },
    []
  );

  // Close panel
  const handleClosePanel = useCallback((kind: PanelKind) => {
    setWorkspaceState((prev) => {
      if (!prev) return null;
      const nextPanels = prev.panels.map((p) =>
        p.kind === kind ? { ...p, open: false } : p
      );
      const nextState = { ...prev, panels: nextPanels };
      saveWorkspaceState(nextState).catch(console.error);
      return nextState;
    });
  }, []);

  // Focus panel (brings to front by incrementing max Z)
  const handleFocusPanel = useCallback((kind: PanelKind) => {
    setWorkspaceState((prev) => {
      if (!prev) return null;
      const maxZ = Math.max(...prev.panels.map((p) => p.z), 1);
      const nextPanels = prev.panels.map((p) =>
        p.kind === kind ? { ...p, z: maxZ + 1 } : p
      );
      return { ...prev, panels: nextPanels };
    });
  }, []);

  // Toggle panel visibility
  const handleTogglePanel = useCallback((kind: PanelKind) => {
    setWorkspaceState((prev) => {
      if (!prev) return null;
      const target = prev.panels.find((p) => p.kind === kind);
      const nextPanels = target
        ? prev.panels.map((p) =>
            p.kind === kind ? { ...p, open: !p.open } : p
          )
        : [
            ...prev.panels,
            {
              kind,
              rect: { x: 120, y: 100, width: 440, height: 320 },
              z: 10,
              collapsed: false,
              docked: null,
              open: true,
            },
          ];
      const nextState = { ...prev, panels: nextPanels };
      saveWorkspaceState(nextState).catch(console.error);
      return nextState;
    });
  }, []);

  // Reset panels to default arrangement
  const handleResetLayout = useCallback(async () => {
    try {
      const reset = await resetWorkspaceLayout();
      const bounds =
        canvasBounds.width > 0 ? canvasBounds : estimateCanvasBounds();
      setWorkspaceState({ ...reset, panels: tidyPanels(reset.panels, bounds) });
    } catch (err) {
      console.error('Failed to reset layout:', err);
    }
  }, [canvasBounds]);

  // Theme cycle (routes through shared TitleBar ui-theme state)
  const handleToggleTheme = useCallback(() => {
    const next = toggleLinearTheme();
    setWorkspaceState((prev) => {
      if (!prev) return null;
      const nextState = { ...prev, theme: next };
      saveWorkspaceState(nextState).catch(console.error);
      return nextState;
    });
  }, []);

  // Toggle reduce motion
  const handleToggleReduceMotion = useCallback(() => {
    setReduceMotion((m) => {
      const next = !m;
      setWorkspaceState((prev) => {
        if (!prev) return null;
        const nextState = { ...prev, reduce_motion: next };
        saveWorkspaceState(nextState).catch(console.error);
        return nextState;
      });
      return next;
    });
  }, []);

  const [projectNotice, setProjectNotice] = useState<string | null>(null);

  const handleProjectNew = useCallback(async () => {
    try {
      await projectNew();
      setProjectNotice(null);
      await fetchInitialState();
    } catch (error) {
      setProjectNotice(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const handleProjectOpen = useCallback(async () => {
    try {
      const picked = await openDialog({ directory: true, multiple: false });
      if (typeof picked !== 'string') return;
      await projectOpen(picked);
      setProjectNotice(null);
      await fetchInitialState();
    } catch (error) {
      setProjectNotice(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const handleProjectSave = useCallback(async () => {
    try {
      await projectSave();
      setProjectNotice(null);
      await fetchInitialState();
    } catch {
      // No folder bound yet: fall through to Save As.
      const picked = await openDialog({ directory: true, multiple: false });
      if (typeof picked !== 'string') return;
      try {
        await projectSaveAs(picked);
        setProjectNotice(null);
        await fetchInitialState();
      } catch (error) {
        setProjectNotice(error instanceof Error ? error.message : String(error));
      }
    }
  }, []);

  // Register global keyboard shortcuts
  useKeyboardShortcuts({
    onSelectWorkspace: handleSelectWorkspace,
    onToggleCommandPalette: () => setIsPaletteOpen((prev) => !prev),
    onToggleShortcuts: () => setIsShortcutsOpen((prev) => !prev),
    onToggleTheme: handleToggleTheme,
    onToggleReduceMotion: handleToggleReduceMotion,
    onToggleInspector: () => setIsInspectorOpen((prev) => !prev),
  });

  const subtabs = WORKSPACE_SUBTABS[activeWorkspace] || [];

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--bg-app)] text-[var(--text)] font-sans antialiased overflow-hidden select-none">
      {/* Top Application Bar (Universal Linear TitleBar — sole ThemeToggle host) */}
      <TitleBar />

      {/* Main Linear Layout */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Collapsible Sidebar (240px / 56px) */}
        <PrimaryRail
          activeWorkspace={activeWorkspace}
          activeSubtabId={activeSubtab}
          onSelectWorkspace={handleSelectWorkspace}
          onSelectSubtab={handleSelectFeature}
          onOpenCommandPalette={() => setIsPaletteOpen(true)}
          onOpenShortcuts={() => setIsShortcutsOpen(true)}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        />

        {/* Center Canvas Area: Breadcrumb + Subtab Top Bar + Workspace Canvas */}
        <div className="flex-1 flex flex-col overflow-hidden relative bg-[var(--bg-app)]">
          <Breadcrumb
            workspaceName={currentWsObj.name}
            isLoading={isLoading}
            onSync={fetchInitialState}
            onProjectNew={handleProjectNew}
            onProjectOpen={handleProjectOpen}
            onProjectSave={handleProjectSave}
            isInspectorOpen={isInspectorOpen}
            onToggleInspector={() => setIsInspectorOpen(!isInspectorOpen)}
            onTogglePanel={handleTogglePanel}
            onResetLayout={handleResetLayout}
            viewMode={viewMode}
            onToggleViewMode={() =>
              setViewMode((v) => (v === 'workspace' ? 'panels' : 'workspace'))
            }
            hideStudioActions={activeWorkspace === 'dashboard' || activeWorkspace === 'settings'}
          />

          {projectNotice && (
            <p className="border-b border-border bg-surface px-4 py-1.5 text-[12px] leading-4 text-red-text" role="alert">
              {projectNotice}
            </p>
          )}

          <SubtabTopBar
            activeSubtab={activeSubtab}
            onSelectSubtab={setActiveSubtab}
            subtabs={subtabs}
          />

          {/* Main Canvas Surface */}
          <main className="flex-1 relative overflow-hidden">
            {viewMode === 'workspace' ? (
              <div className="h-full w-full overflow-y-auto overflow-x-hidden">
                {activeWorkspace === 'multitrack' && activeSubtab === 'arranger' ? (
                  renderActiveWorkspace(
                    activeWorkspace,
                    activeSubtab,
                    isNative,
                    theme,
                    handleToggleTheme,
                    reduceMotion,
                    () => setReduceMotion(!reduceMotion),
                    handleResetLayout,
                    transport,
                    handleSelectFeature
                  )
                ) : (
                  <PageShell>
                    {renderActiveWorkspace(
                      activeWorkspace,
                      activeSubtab,
                      isNative,
                      theme,
                      handleToggleTheme,
                      reduceMotion,
                      () => setReduceMotion(!reduceMotion),
                      handleResetLayout,
                      transport,
                      handleSelectFeature
                    )}
                  </PageShell>
                )}
              </div>
            ) : (
              <div ref={canvasRef} className="h-full w-full relative overflow-hidden p-4">
                {/* Canvas is the content; no decorative watermark behind panels. */}

                {/* Render Floating Panels from Persisted Workspace (open only, clamped on-screen) */}
                {displayPanels
                  .filter((panel) => panel.open)
                  .map((panel) => (
                  <PanelContainer
                    key={panel.kind}
                    panel={panel}
                    bounds={canvasBounds}
                    onUpdate={handleUpdatePanel}
                    onClose={handleClosePanel}
                    onFocus={handleFocusPanel}
                  >
                    {renderPanelContent(panel.kind, transport)}
                  </PanelContainer>
                ))}
              </div>
            )}
          </main>
        </div>

        {/* Right Collapsible Inspector Drawer (280px, toggled via Ctrl+B) */}
        <InspectorDrawer
          open={isInspectorOpen}
          onClose={() => setIsInspectorOpen(false)}
          activeWorkspaceName={currentWsObj.name}
        />
      </div>

      {/* Bottom Docked Transport & Playback Player Bar (64px) */}
      <DockedPlayer
        durationSecs={transport.durationSecs}
        sampleRate={projectSummary?.sample_rate || 48000}
        playing={transport.playing}
        currentTime={transport.positionSecs}
        volume={transport.volume}
        loopEnabled={transport.loopEnabled}
        peakL={transport.peakL}
        peakR={transport.peakR}
        isClipping={transport.isClipping}
        onTogglePlay={transport.togglePlay}
        onStop={transport.stop}
        onSeek={transport.seek}
        onSetVolume={transport.setVolume}
        onToggleLoop={transport.toggleLoop}
      />

      {/* Command Palette Modal (Ctrl+K) */}
      <CommandPalette
        open={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        onSelectWorkspace={handleSelectWorkspace}
        onTogglePanel={handleTogglePanel}
        onResetLayout={handleResetLayout}
        onToggleTheme={handleToggleTheme}
        onOpenShortcuts={() => {
          setIsPaletteOpen(false);
          setIsShortcutsOpen(true);
        }}
        theme={theme}
      />

      {/* Keyboard Shortcuts Cheatsheet Modal (F1) */}
      <ShortcutsModal
        open={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
    </div>
  );
}

/** Render active workspace view based on primary rail and subtabs */
function renderActiveWorkspace(
  workspace: string,
  subtab: string,
  isNative: boolean,
  theme: 'dark' | 'light',
  onToggleTheme: () => void,
  reduceMotion: boolean,
  onToggleReduceMotion: () => void,
  onResetLayout: () => void,
  transport: ReturnType<typeof useTransport>,
  onOpenFeature: (id: string, subtab?: string) => void,
) {
  switch (workspace) {
    case 'dashboard':
      return (
        <DashboardWorkspace theme={theme} onOpenFeature={onOpenFeature} />
      );

    case 'system_health':
      return <SystemHealthWorkspace isNative={isNative} />;

    case 'settings':
      if (subtab === 'models_cat') {
        return <ModelsWorkspace />;
      }
      return (
        <SettingsWorkspace
          subtab={subtab}
          theme={theme}
          onToggleTheme={onToggleTheme}
          reduceMotion={reduceMotion}
          onToggleReduceMotion={onToggleReduceMotion}
          onResetLayout={onResetLayout}
        />
      );

    case 'voice':
      if (subtab === 'tts' || subtab === 'batch') {
        return <GenerateWorkspace subtab={subtab} />;
      }
      if (subtab === 'models') {
        return <ModelsWorkspace />;
      }
      return <VoicesWorkspace subtab={subtab} />;

    case 'effects':
      return <EffectsWorkspace subtab={subtab} />;

    case 'audiobook':
      return <StoriesWorkspace subtab={subtab} />;

    case 'tools':
      return <CapturesWorkspace subtab={subtab} onSeek={transport.seek} />;

    case 'dubbing':
      return <DubbingWorkspace subtab={subtab} />;

    case 'multitrack':
    default:
      return (
        <MultitrackWorkspace
          subtab={subtab}
          currentTimeSecs={transport.positionSecs}
          isPlaying={transport.playing}
          onSeek={transport.seek}
          onTogglePlay={transport.togglePlay}
        />
      );
  }
}

/** Render distinct internal content for each studio floating panel using kit primitives */
function renderPanelContent(
  kind: PanelKind,
  transport: ReturnType<typeof useTransport>
) {
  switch (kind) {
    case 'timeline':
      return (
        <TimelineWaveformPanel
          currentTime={transport.positionSecs}
          duration={transport.durationSecs}
          isPlaying={transport.playing}
          loopEnabled={transport.loopEnabled}
          loopStart={transport.loopStartSecs}
          loopEnd={transport.loopEndSecs}
          onSeek={transport.seek}
          onTogglePlay={transport.togglePlay}
          onToggleLoop={transport.toggleLoop}
        />
      );

    case 'mixer':
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[var(--color-surface-2)] border border-[var(--color-border)] space-y-2">
              <div className="text-[12px] font-medium text-[var(--color-accent)]">Master</div>
              <Slider
                label="Volume"
                value={transport.volume * 100}
                min={0}
                max={150}
                onChange={(value) => transport.setVolume(value / 100)}
                unit="%"
              />
              <div className="h-14 flex justify-center">
                <Meter
                  leftLevel={transport.peakL}
                  rightLevel={transport.peakR}
                  orientation="vertical"
                  showLabels={false}
                />
              </div>
            </div>
          </div>
        </div>
      );

    case 'transport':
      return (
        <div className="flex flex-col items-center justify-center gap-3 py-2">
          <div className="text-xl font-mono font-medium text-[var(--color-accent)] tabular-nums">
            {new Date(transport.positionSecs * 1000).toISOString().substring(14, 22)}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="xs" onClick={() => transport.seek(0)}>0:00</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={transport.togglePlay}
              leftIcon={<Play className="w-3.5 h-3.5 fill-current" />}
            >
              {transport.playing ? 'Pause' : 'Play'}
            </Button>
            <Button variant="secondary" size="xs" onClick={transport.toggleLoop}>
              {transport.loopEnabled ? 'Loop On' : 'Loop'}
            </Button>
          </div>
        </div>
      );

    case 'voice_lab':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <Mic className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-[12px] font-medium text-[var(--color-fg)]">No reference sample</p>
          <p className="max-w-[220px] text-[12px] text-[var(--color-fg-muted)]">
            Cloning starts from the Voice Studio workspace, with consent.
          </p>
        </div>
      );

    case 'effects':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <Sparkles className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-[12px] font-medium text-[var(--color-fg)]">No stages</p>
          <p className="max-w-[220px] text-[12px] text-[var(--color-fg-muted)]">
            Build the effect chain in DSP & Effects.
          </p>
        </div>
      );

    case 'models':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <Cpu className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-[12px] font-medium text-[var(--color-fg)]">No models listed</p>
          <p className="max-w-[220px] text-[12px] text-[var(--color-fg-muted)]">
            The catalogue lives in Voice Studio.
          </p>
        </div>
      );

    case 'media_bin':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <FolderOpen className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-[12px] font-medium text-[var(--color-fg)]">Media bin empty</p>
          <p className="max-w-[220px] text-[12px] text-[var(--color-fg-muted)]">
            Imported takes appear here.
          </p>
        </div>
      );

    case 'ai_activity':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <Activity className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-[12px] font-medium text-[var(--color-fg)]">No agent activity</p>
          <p className="max-w-[220px] text-[12px] text-[var(--color-fg-muted)]">
            Activity appears once AI control is attached.
          </p>
        </div>
      );

    case 'inspector':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <Info className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-xs font-medium text-[var(--color-fg)]">No clip selected</p>
          <p className="text-[12px] text-[var(--color-fg-muted)] max-w-[220px]">
            Select a clip on the timeline to inspect its gain, fades and source here.
          </p>
        </div>
      );

    case 'export_queue':
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
          <DownloadCloud className="w-5 h-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
          <p className="text-xs font-medium text-[var(--color-fg)]">No renders queued</p>
          <p className="text-[12px] text-[var(--color-fg-muted)] max-w-[220px]">
            Exported masters and stems will appear here with their progress.
          </p>
        </div>
      );

    default:
      return (
        <div className="p-4 text-center text-[var(--color-fg-muted)]">
          Panel content active.
        </div>
      );
  }
}
