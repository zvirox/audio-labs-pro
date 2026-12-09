/**
 * Audio Labs Pro - Multitrack DAW Workspace
 *
 * Full non-linear multitrack arranger, clip envelopes, magnetic snapping,
 * and zero-latency editing with complete keyboard shortcut parity.
 */

import { useState, useEffect, useCallback } from 'react';
import { Button } from '../kit/Button';
import { Slider } from '../kit/Slider';
import { MultitrackCanvas } from '../timeline/MultitrackCanvas';
import type {
  TimelineDto,
  TimelineCommandPayload,
  TrackViewMode,
} from '../timeline/types';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  getTimelineState,
  timelineExport,
  timelineImportAudio,
  timelineUndo,
  timelineRedo,
  timelineSplitClip,
  timelineDeleteSelected,
  timelineCut,
  timelineCopy,
  timelinePaste,
  timelineMoveClip,
  timelineTrimClip,
  timelineSetClipFades,
  timelineSetLoopRange,
  timelineSetSelection,
  timelineSelectClip,
  timelineSetTrackViewMode,
  timelineSetSpectralSelection,
  timelineSetClipPanEnvelope,
  timelineSlipClip,
  listenSessionRevision,
} from '../ipc/client';
import {
  Download,
  FolderOpen,
  Scissors,
  Trash2,
  Undo2,
  Redo2,
  Magnet,
  Waves,
  ZoomIn,
  ZoomOut,
  Play,
  Pause,
  RotateCcw,
  Layers,
} from 'lucide-react';

import { ConsoleMixerView, CueMarkersView, EnvelopesView } from './MultitrackSubtabs';

/** Human labels for track view modes (no raw enum values on a primary surface). */
const VIEW_MODE_LABELS: Record<TrackViewMode, string> = {
  waveform: 'Wave',
  spectrogram: 'Spectral',
  split: 'Split',
};

const VIEW_MODE_OPTIONS: { id: TrackViewMode; label: string; title: string }[] = [
  { id: 'waveform', label: 'Wave', title: 'Waveform view' },
  { id: 'spectrogram', label: 'Spectral', title: 'Spectrogram view' },
  { id: 'split', label: 'Split', title: 'Waveform and spectrogram together' },
];

export interface MultitrackWorkspaceProps {
  subtab?: string;
  currentTimeSecs: number;
  isPlaying: boolean;
  onSeek: (secs: number) => void;
  onTogglePlay?: () => void;
}

export function MultitrackWorkspace({
  subtab = 'arranger',
  currentTimeSecs,
  isPlaying,
  onSeek,
  onTogglePlay,
}: MultitrackWorkspaceProps) {
  const [timeline, setTimeline] = useState<TimelineDto | null>(null);
  const [zoom, setZoom] = useState<number>(80); // 80px per second default
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [rippleEnabled, setRippleEnabled] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>('Ready');

  // View switch state: pressed only when every track agrees on the mode.
  const viewModeValues = (timeline?.tracks ?? []).map((t) => t.view_mode || 'waveform');
  const activeViewMode: TrackViewMode | null =
    viewModeValues.length > 0 && viewModeValues.every((mode) => mode === viewModeValues[0])
      ? viewModeValues[0]
      : null;

  // Status bar reads the clip name, never the raw clip id.
  const selectedClip =
    timeline?.selected_clip_id != null
      ? timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === timeline.selected_clip_id)
      : undefined;
  const selectedClipName = selectedClip?.name?.trim();

  // Load initial timeline from backend
  const fetchTimeline = useCallback(async () => {
    try {
      const data = await getTimelineState();
      setTimeline(data);
    } catch (err) {
      console.error('Failed to load timeline state:', err);
    }
  }, []);

  useEffect(() => {
    fetchTimeline();
    const unlisten = listenSessionRevision(() => {
      fetchTimeline();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [fetchTimeline]);

  // Command handlers
  const handleUndo = useCallback(async () => {
    if (!timeline?.can_undo) return;
    try {
      const next = await timelineUndo();
      setTimeline(next);
      setStatusMessage('Undone previous edit');
    } catch (err) {
      console.error('Undo failed:', err);
    }
  }, [timeline]);

  const handleRedo = useCallback(async () => {
    if (!timeline?.can_redo) return;
    try {
      const next = await timelineRedo();
      setTimeline(next);
      setStatusMessage('Redone edit');
    } catch (err) {
      console.error('Redo failed:', err);
    }
  }, [timeline]);

  const handleImportAudio = useCallback(async () => {
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: 'Audio', extensions: ['wav', 'flac', 'ogg', 'mp3', 'm4a'] }],
      });
      if (typeof picked !== 'string') return;
      const next = await timelineImportAudio(picked);
      setTimeline(next);
      setStatusMessage(`Imported ${picked.split('/').pop() ?? picked}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Import failed');
    }
  }, []);

  const handleExportTimeline = useCallback(async () => {
    try {
      const picked = await saveDialog({
        filters: [
          { name: 'WAV', extensions: ['wav'] },
          { name: 'FLAC', extensions: ['flac'] },
        ],
        defaultPath: 'mix.wav',
      });
      if (typeof picked !== 'string') return;
      const format = picked.toLowerCase().endsWith('.flac') ? 'flac' : 'wav';
      const report = await timelineExport(picked, format);
      setStatusMessage(`Exported ${report.duration_secs.toFixed(1)}s to ${report.path}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Export failed');
    }
  }, []);

  const handleSplitAtPlayhead = useCallback(async () => {
    if (!timeline) return;
    // Find clip under playhead
    let targetClipId: string | null = timeline.selected_clip_id;
    if (!targetClipId) {
      for (const track of timeline.tracks) {
        const found = track.clips.find(
          (c) =>
            currentTimeSecs >= c.timeline_start_secs &&
            currentTimeSecs <= c.timeline_start_secs + c.duration_secs
        );
        if (found) {
          targetClipId = found.id;
          break;
        }
      }
    }

    if (!targetClipId) {
      setStatusMessage('No clip under playhead to split');
      return;
    }

    try {
      const next = await timelineSplitClip(targetClipId, currentTimeSecs);
      setTimeline(next);
      setStatusMessage(`Split clip at ${currentTimeSecs.toFixed(2)}s`);
    } catch (err) {
      setStatusMessage(`Split rejected: ${err}`);
    }
  }, [timeline, currentTimeSecs]);

  const handleDeleteSelected = useCallback(async () => {
    if (!timeline?.selected_clip_id) {
      setStatusMessage('No clip selected to delete');
      return;
    }
    try {
      const next = await timelineDeleteSelected(rippleEnabled);
      setTimeline(next);
      setStatusMessage('Deleted clip');
    } catch (err) {
      setStatusMessage(`Delete failed: ${err}`);
    }
  }, [timeline, rippleEnabled]);

  const handleCut = useCallback(async () => {
    if (!timeline?.selected_clip_id) return;
    try {
      const next = await timelineCut(rippleEnabled);
      setTimeline(next);
      setStatusMessage('Cut clip to clipboard');
    } catch (err) {
      console.error(err);
    }
  }, [timeline, rippleEnabled]);

  const handleCopy = useCallback(async () => {
    await timelineCopy();
    setStatusMessage('Copied clip to clipboard');
  }, []);

  const handlePaste = useCallback(async () => {
    try {
      const next = await timelinePaste();
      setTimeline(next);
      setStatusMessage('Pasted from clipboard');
    } catch (err) {
      console.error(err);
    }
  }, []);

  const handleSelectAll = useCallback(async () => {
    if (!timeline) return;
    const next = await timelineSetSelection(0, timeline.duration_secs);
    setTimeline(next);
    setStatusMessage('Selected all');
  }, [timeline]);

  const handleSetAllViewModes = useCallback(
    async (mode: 'waveform' | 'spectrogram' | 'split') => {
      if (!timeline) return;
      for (const track of timeline.tracks) {
        await timelineSetTrackViewMode(track.id, mode);
      }
      fetchTimeline();
      setStatusMessage(`All tracks: ${VIEW_MODE_LABELS[mode]}`);
    },
    [timeline, fetchTimeline]
  );

  // Handle command from canvas dragging
  const handleDispatchCommand = useCallback(
    async (cmd: TimelineCommandPayload) => {
      try {
        let next: TimelineDto | null = null;
        switch (cmd.type) {
          case 'seek':
            onSeek(cmd.positionSecs);
            break;
          case 'move_clip':
            next = await timelineMoveClip(cmd.clipId, cmd.targetTrackId, cmd.newStartSecs);
            break;
          case 'trim_clip':
            next = await timelineTrimClip(cmd.clipId, cmd.newStartSecs, cmd.newDurationSecs);
            break;
          case 'set_clip_fades':
            next = await timelineSetClipFades(cmd.clipId, cmd.fadeInSecs, cmd.fadeOutSecs);
            break;
          case 'set_loop_range':
            next = await timelineSetLoopRange(cmd.startSecs, cmd.endSecs, cmd.enabled);
            break;
          case 'set_selection':
            next = await timelineSetSelection(cmd.startSecs, cmd.endSecs);
            break;
          case 'select_clip':
            next = await timelineSelectClip(cmd.clipId);
            break;
          case 'set_track_view_mode':
            next = await timelineSetTrackViewMode(cmd.trackId, cmd.viewMode);
            setStatusMessage(`Track view: ${VIEW_MODE_LABELS[cmd.viewMode]}`);
            break;
          case 'set_spectral_selection':
            next = await timelineSetSpectralSelection(cmd.trackId, cmd.selection);
            setStatusMessage('Spectral selection updated');
            break;
          case 'set_clip_pan_envelope':
            next = await timelineSetClipPanEnvelope(cmd.clipId, cmd.points);
            setStatusMessage('Pan envelope updated');
            break;
          case 'slip_clip':
            next = await timelineSlipClip(cmd.clipId, cmd.deltaSecs);
            setStatusMessage(`Slipped clip by ${cmd.deltaSecs >= 0 ? '+' : ''}${cmd.deltaSecs.toFixed(3)}s`);
            break;
        }
        if (next) setTimeline(next);
      } catch (err) {
        console.error('Command dispatch error:', err);
      }
    },
    [onSeek]
  );

  // Keyboard shortcut listener for all timeline commands
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl?.getAttribute('contenteditable') === 'true'
      ) {
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        } else if (e.key === 'y' || e.key === 'Y') {
          e.preventDefault();
          handleRedo();
        } else if (e.key === 'b' || e.key === 'B') {
          e.preventDefault();
          handleSplitAtPlayhead();
        } else if (e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          handleCopy();
        } else if (e.key === 'x' || e.key === 'X') {
          e.preventDefault();
          handleCut();
        } else if (e.key === 'v' || e.key === 'V') {
          e.preventDefault();
          handlePaste();
        } else if (e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          handleSelectAll();
        } else if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          setZoom((z) => Math.min(1000, z * 1.25));
        } else if (e.key === '-') {
          e.preventDefault();
          setZoom((z) => Math.max(10, z * 0.8));
        }
      } else {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          handleDeleteSelected();
        } else if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          setRippleEnabled((prev) => !prev);
        } else if (e.key === 's' || e.key === 'S') {
          e.preventDefault();
          setSnapEnabled((prev) => !prev);
        } else if (e.key === 'Home') {
          e.preventDefault();
          onSeek(0);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDeleteSelected,
    handleCut,
    handleCopy,
    handlePaste,
    handleSelectAll,
    onSeek,
  ]);

  if (!timeline) {
    return (
      <div className="h-full flex items-center justify-center text-muted">
        <Layers className="w-6 h-6 animate-spin mr-2 text-primary-text" />
        Loading multitrack session...
      </div>
    );
  }

  if (subtab === 'mixer') {
    return (
      <ConsoleMixerView
        timeline={timeline}
        currentTimeSecs={currentTimeSecs}
        onUpdateTimeline={setTimeline}
        onSeek={onSeek}
        onStatus={setStatusMessage}
      />
    );
  }

  if (subtab === 'markers') {
    return (
      <CueMarkersView
        timeline={timeline}
        currentTimeSecs={currentTimeSecs}
        onUpdateTimeline={setTimeline}
        onSeek={onSeek}
        onStatus={setStatusMessage}
      />
    );
  }

  if (subtab === 'automation') {
    return (
      <EnvelopesView
        timeline={timeline}
        currentTimeSecs={currentTimeSecs}
        onUpdateTimeline={setTimeline}
        onSeek={onSeek}
        onStatus={setStatusMessage}
      />
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-app select-none">
      {/* Arranger Top Toolbar */}
      <div className="min-h-10 border-b border-border px-3 py-1 flex flex-wrap items-center justify-between gap-4 bg-surface flex-shrink-0 z-10">
        {/* Left: Edit Operations */}
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="secondary"
            size="xs"
            onClick={handleUndo}
            disabled={!timeline.can_undo}
            leftIcon={<Undo2 className="w-4 h-4" />}
            title="Undo last edit (Ctrl+Z)"
          >
            Undo
          </Button>
          <Button
            variant="secondary"
            size="xs"
            onClick={handleRedo}
            disabled={!timeline.can_redo}
            leftIcon={<Redo2 className="w-4 h-4" />}
            title="Redo undone edit (Ctrl+Y)"
          >
            Redo
          </Button>

          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />

          <Button
            variant="secondary"
            size="xs"
            onClick={handleImportAudio}
            leftIcon={<FolderOpen className="w-4 h-4" />}
            title="Import audio file to the timeline"
          >
            Import
          </Button>

          <Button
            variant="secondary"
            size="xs"
            onClick={handleExportTimeline}
            leftIcon={<Download className="w-4 h-4" />}
            title="Render the timeline mix to WAV or FLAC"
          >
            Export
          </Button>

          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />

          <Button
            variant="secondary"
            size="xs"
            onClick={handleSplitAtPlayhead}
            leftIcon={<Scissors className="w-4 h-4 text-primary-text" />}
            title="Split clip at playhead (Ctrl+B)"
          >
            Split
          </Button>

          <Button
            variant="secondary"
            size="xs"
            onClick={handleDeleteSelected}
            disabled={!timeline.selected_clip_id}
            leftIcon={<Trash2 className="w-4 h-4 text-red-text" />}
            title="Delete selected clip (Delete)"
          >
            Delete
          </Button>

          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />

          {/* Magnetic Snapping Toggle */}
          <Button
            variant={snapEnabled ? 'primary' : 'secondary'}
            size="xs"
            onClick={() => setSnapEnabled(!snapEnabled)}
            leftIcon={<Magnet className="w-4 h-4 text-muted" />}
            title="Magnetic snapping (S)"
          >
            Snap
          </Button>

          {/* Ripple Mode Toggle */}
          <Button
            variant={rippleEnabled ? 'primary' : 'secondary'}
            size="xs"
            onClick={() => setRippleEnabled(!rippleEnabled)}
            leftIcon={<Waves className="w-4 h-4 text-purple" />}
            title="Ripple editing (R)"
          >
            Ripple
          </Button>

          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />

          {/* Clip view switch — the only view mode control */}
          <div
            role="group"
            aria-label="Clip view"
            className="flex items-center gap-0.5 rounded border border-border bg-app p-0.5"
          >
            {VIEW_MODE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => handleSetAllViewModes(option.id)}
                aria-pressed={activeViewMode === option.id}
                title={option.title}
                className={`rounded px-2 py-0.5 text-[12px] leading-4 transition-colors ${
                  activeViewMode === option.id
                    ? 'bg-primary-tint text-primary-text'
                    : 'text-muted hover:bg-hover hover:text-fg'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {/* Center: Playhead Timecode & Status */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="font-mono text-[13px] leading-5 font-medium text-primary-text bg-surface-2 px-2 py-1 rounded border border-border tabular-nums">
            {new Date(currentTimeSecs * 1000).toISOString().substring(14, 22)}
          </div>
          <span className="hidden text-[12px] leading-4 text-muted font-sans xl:inline">
            {statusMessage}
          </span>
        </div>

        {/* Right: Zoom & Transport */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            variant="icon"
            size="xs"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(10, z * 0.8))}
            leftIcon={<ZoomOut className="w-3.5 h-3.5" />}
            title="Zoom out (Ctrl+-)"
          />
          <div className="w-16 hidden xl:block">
            <Slider
              value={zoom}
              min={10}
              max={400}
              onChange={setZoom}
            />
          </div>
          <Button
            variant="icon"
            size="xs"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(1000, z * 1.25))}
            leftIcon={<ZoomIn className="w-3.5 h-3.5" />}
            title="Zoom in (Ctrl++)"
          />

          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />

          <Button
            variant="icon"
            size="xs"
            aria-label="Rewind to start"
            onClick={() => onSeek(0)}
            leftIcon={<RotateCcw className="w-4 h-4" />}
            title="Rewind to start (Home)"
          />

          {onTogglePlay && (
            <Button
              variant={isPlaying ? 'secondary' : 'primary'}
              size="xs"
              onClick={onTogglePlay}
              leftIcon={
                isPlaying ? (
                  <Pause className="w-4 h-4 fill-current text-muted" />
                ) : (
                  <Play className="w-4 h-4 fill-current text-primary-text" />
                )
              }
              title="Play or pause (Space)"
            >
              {isPlaying ? 'Pause' : 'Play'}
            </Button>
          )}
        </div>
      </div>

      {/* Main Multitrack Canvas Arranger Area */}
      <div className="flex-1 relative overflow-hidden">
        <MultitrackCanvas
          timeline={timeline}
          currentTimeSecs={currentTimeSecs}
          isPlaying={isPlaying}
          onSeek={onSeek}
          onSelectClip={(id) => handleDispatchCommand({ type: 'select_clip', clipId: id })}
          onDispatchCommand={handleDispatchCommand}
          zoom={zoom}
          onZoomChange={setZoom}
          snapEnabled={snapEnabled}
          rippleEnabled={rippleEnabled}
        />
      </div>

      {/* Footer Track & Clip Status Bar */}
      <div className="min-h-6 flex-shrink-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border bg-app px-3 py-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-[12px] leading-4 text-muted">
            Tracks <span className="font-mono tabular-nums text-fg">{timeline.tracks.length}</span>
          </span>
          <span className="text-[12px] leading-4 text-muted">
            Clips{' '}
            <span className="font-mono tabular-nums text-fg">
              {timeline.tracks.reduce((sum, t) => sum + t.clips.length, 0)}
            </span>
          </span>
          {selectedClipName ? (
            <span className="text-[12px] leading-4 text-muted">
              Clip <span className="font-mono text-primary-text">{selectedClipName}</span>
            </span>
          ) : (
            <span className="text-[12px] leading-4 text-faint">No clip selected</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-[12px] leading-4 text-muted">
            Undo <span className="font-mono tabular-nums text-fg">{timeline.undo_steps}</span>
          </span>
          <span className="text-[12px] leading-4 text-muted">
            Redo <span className="font-mono tabular-nums text-fg">{timeline.redo_steps}</span>
          </span>
          <span className="text-[12px] leading-4 text-muted">
            Rate <span className="font-mono tabular-nums text-fg">{timeline.sample_rate} Hz</span>
          </span>
        </div>
      </div>
    </div>
  );
}
