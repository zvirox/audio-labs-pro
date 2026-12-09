import { useEffect, useState } from 'react';
import {
  Pause,
  Play,
  Repeat,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  previewClear,
  previewPause,
  previewPlay,
  previewSeek,
  previewState,
  previewStop,
} from '../ipc/client';
import type { PreviewState } from '../ipc/types';
import { Meter } from '../kit/Meter';
import { Slider } from '../kit/Slider';
import { formatTimecode } from '../timeline/timelineMath';

export interface DockedPlayerProps {
  durationSecs?: number;
  sampleRate?: number;
  playing?: boolean;
  currentTime?: number;
  volume?: number;
  loopEnabled?: boolean;
  peakL?: number;
  peakR?: number;
  isClipping?: boolean;
  onTogglePlay?: () => void;
  onStop?: () => void;
  onSeek?: (secs: number) => void;
  onSetVolume?: (vol: number) => void;
  onToggleLoop?: () => void;
}

export function DockedPlayer({
  durationSecs = 20.0,
  sampleRate = 48000,
  playing,
  currentTime,
  volume = 1.0,
  loopEnabled,
  peakL = 0.0,
  peakR = 0.0,
  isClipping = false,
  onTogglePlay,
  onStop,
  onSeek,
  onSetVolume,
  onToggleLoop,
}: DockedPlayerProps) {
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localLooping, setLocalLooping] = useState(false);
  const [localTime, setLocalTime] = useState(0.0);
  const [localVolume, setLocalVolume] = useState(volume);
  const [isMuted, setIsMuted] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  // The backend preview player is independent of the project timeline; poll
  // its snapshot so the source chip and controls stay in sync when a voice
  // audition starts playback from another workspace.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await previewState();
        if (!cancelled) setPreview(next.loaded ? next : null);
      } catch {
        if (!cancelled) setPreview(null);
      }
    };
    void poll();
    const timer = window.setInterval(poll, 250);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const previewActive = preview !== null;
  const activePlaying = previewActive ? preview.playing : playing !== undefined ? playing : localPlaying;
  const activeTime = previewActive ? preview.position_secs : currentTime !== undefined ? currentTime : localTime;
  const activeDuration = previewActive ? preview.duration_secs : durationSecs;
  const activeSampleRate = previewActive && preview.sample_rate > 0 ? preview.sample_rate : sampleRate;
  const activePeakL = previewActive ? preview.peak_l : peakL;
  const activePeakR = previewActive ? preview.peak_r : peakR;
  const activeLooping = loopEnabled !== undefined ? loopEnabled : localLooping;
  const activeVolume = volume !== undefined ? volume : localVolume;

  const handlePlayToggle = () => {
    if (previewActive) {
      const action = preview.playing ? previewPause() : previewPlay();
      void action.then(setPreview).catch(() => {});
      return;
    }
    if (onTogglePlay) {
      onTogglePlay();
    } else {
      setLocalPlaying(!localPlaying);
    }
  };

  const handleStop = () => {
    if (previewActive) {
      void previewStop().then(setPreview).catch(() => {});
      return;
    }
    if (onStop) {
      onStop();
    } else {
      setLocalPlaying(false);
      setLocalTime(0.0);
    }
  };

  const handleSeek = (newTime: number) => {
    if (previewActive) {
      void previewSeek(newTime).then(setPreview).catch(() => {});
      return;
    }
    if (onSeek) {
      onSeek(newTime);
    } else {
      setLocalTime(newTime);
    }
  };

  const handleClearPreview = () => {
    void previewClear()
      .then((next) => setPreview(next.loaded ? next : null))
      .catch(() => {});
  };

  const handleVolumeChange = (newVol: number) => {
    if (onSetVolume) {
      onSetVolume(newVol);
    } else {
      setLocalVolume(newVol);
    }
    if (isMuted) setIsMuted(false);
  };

  const handleLoopToggle = () => {
    if (onToggleLoop) {
      onToggleLoop();
    } else {
      setLocalLooping(!localLooping);
    }
  };

  return (
    <footer
      aria-label="Global Transport Bar"
      className="flex h-14 shrink-0 items-center justify-between gap-4 border-t border-border bg-surface px-4 text-fg select-none"
    >
      {/* Left: Transport Controls */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleStop}
          aria-label="Stop"
          title="Stop (Shift+Space)"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-muted hover:border-border-strong hover:bg-hover hover:text-fg transition-colors duration-[var(--duration-quick)] cursor-pointer"
        >
          <Square className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={handlePlayToggle}
          aria-label={activePlaying ? 'Pause' : 'Play'}
          title="Play / Pause (Space)"
          className="inline-flex h-8 w-9 items-center justify-center rounded-md border border-primary bg-primary text-primary-fg hover:bg-primary-hover transition-colors duration-[var(--duration-quick)] cursor-pointer"
        >
          {activePlaying ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
        </button>

        <button
          type="button"
          onClick={handleLoopToggle}
          disabled={previewActive}
          aria-label="Toggle Loop"
          title={previewActive ? 'Loop applies to the project timeline' : 'Loop (L)'}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors duration-[var(--duration-quick)] cursor-pointer ${
            activeLooping
              ? 'border-primary bg-primary-tint text-primary-text'
              : 'border-border bg-surface-2 text-muted hover:border-border-strong hover:bg-hover hover:text-fg'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" />
        </button>

        {previewActive && (
          <span className="ml-1 inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 py-1 pl-2.5 pr-1 text-[12px] text-fg">
            <span className="truncate" title={preview.path ?? undefined}>
              {preview.name ?? 'Preview'}
            </span>
            <button
              type="button"
              onClick={handleClearPreview}
              aria-label="Clear preview"
              title="Clear preview"
              className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
      </div>

      {/* Center: Timecode & Scrub Bar */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="w-20 shrink-0 text-right font-mono text-[12px] font-medium text-fg tabular-nums">
          {formatTimecode(activeTime)}
        </span>
        <Slider
          value={activeTime}
          min={0}
          max={Math.max(1, activeDuration)}
          step={0.05}
          ariaLabel="Playback timeline scrubber"
          onChange={handleSeek}
          className="flex-1"
        />
        <span className="w-20 shrink-0 font-mono text-[12px] text-muted tabular-nums">
          {formatTimecode(activeDuration)}
        </span>
      </div>

      {/* Right: Meter, Sample Rate & Master Volume */}
      <div className="hidden items-center gap-4 md:flex">
        <div className="flex items-center gap-2">
          <Meter
            leftLevel={isMuted ? 0 : activePeakL}
            rightLevel={isMuted ? 0 : activePeakR}
            className="w-28"
          />
          {isClipping && (
            <span className="rounded border border-red bg-chip-red px-1.5 py-0.5 text-[12px] font-semibold text-red-text">
              CLIP
            </span>
          )}
        </div>

        <span className="rounded border border-border bg-surface-2 px-2 py-1 text-[12px] font-medium text-muted tabular-nums">
          {(activeSampleRate / 1000).toFixed(1)} kHz
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsMuted((prev) => !prev)}
            aria-label={isMuted ? 'Unmute master output' : 'Mute master output'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg cursor-pointer"
          >
            {isMuted || activeVolume === 0 ? (
              <VolumeX className="h-3.5 w-3.5 text-red-text" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>
          <Slider
            value={isMuted ? 0 : activeVolume}
            min={0}
            max={1}
            step={0.01}
            ariaLabel="Master output volume"
            onChange={handleVolumeChange}
            className="w-24"
          />
        </div>
      </div>
    </footer>
  );
}
