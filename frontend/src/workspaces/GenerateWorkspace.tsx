/// <reference types="vite/client" />
/**
 * Audio Labs Pro - Speech Generation & Batch Takes Workspace
 *
 * - `tts`: Real TTS synthesis prompt box + take history backed by `desktopTtsSynthesize`
 * - `batch`: Multi-item batch TTS synthesis queue rendering real WAV files
 */

import { useState, useEffect } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Slider } from '../kit/Slider';
import {
  deleteTake,
  desktopTtsSynthesize,
  getVoiceProfiles,
  isTauriEnvironment,
  listTakes,
  previewLoad,
  previewPlay,
  timelineImportAudio,
} from '../ipc/client';
import type { VoiceProfile } from '../ipc/types';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import {
  Sparkles,
  Play,
  RotateCcw,
  Volume2,
  Clock,
  Plus,
  Layers,
  ListPlus,
  FolderOpen,
  Trash2,
} from 'lucide-react';

export interface TakeItem {
  id: string;
  voiceName: string;
  text: string;
  duration: number;
  timestamp: string;
  speed: number;
  path?: string;
  engine?: string;
}

interface BatchItem {
  id: string;
  voiceId: string;
  text: string;
  status: 'pending' | 'done' | 'error';
  outputPath?: string;
}

/**
 * Browser previews get hardcoded demo profiles from the IPC layer
 * (`ipc/voice.ts`). They stay hidden unless fixtures are explicitly enabled, so
 * no production build presents fabricated voices (DESIGN.md Part 6 rule).
 */
const FIXTURES_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_ALP_DEV_FIXTURES === '1';

/** Demo batch cues, kept for fixture runs only — never seeded by default. */
const INITIAL_BATCH_QUEUE: BatchItem[] =
  import.meta.env.VITE_ALP_DEV_FIXTURES === '1'
    ? [
        {
          id: 'b-1',
          voiceId: 'builtin-narrator',
          text: 'Chapter one opens in a quiet local studio.',
          status: 'pending',
        },
        {
          id: 'b-2',
          voiceId: 'builtin-narrator',
          text: 'All audio synthesis stays strictly offline.',
          status: 'pending',
        },
      ]
    : [];

const FIELD_CLASS =
  'w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-fg focus:border-primary focus:outline-none';

const LABEL_CLASS = 'mb-1.5 block text-[12px] font-medium text-muted';

export interface GenerateWorkspaceProps {
  subtab?: string;
}

export function GenerateWorkspace({ subtab = 'tts' }: GenerateWorkspaceProps) {
  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>('');
  const [promptText, setPromptText] = useState<string>('');
  const [speed, setSpeed] = useState<number>(1.0);
  const [pitch, setPitch] = useState<number>(0.0);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [takes, setTakes] = useState<TakeItem[]>([]);
  const [playingTakeId, setPlayingTakeId] = useState<string | null>(null);

  // Batch Takes Queue state
  const [batchQueue, setBatchQueue] = useState<BatchItem[]>(INITIAL_BATCH_QUEUE);
  const [batchText, setBatchText] = useState('');
  const [batchRunning, setBatchRunning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listTakes()
      .then((files) => {
        if (cancelled) return;
        setTakes(
          files.map((f) => ({
            id: f.path,
            voiceName: f.name.replace(/\.wav$/, ''),
            text: '',
            duration: +f.duration_secs.toFixed(1),
            timestamp: f.modified_unix
              ? new Date(f.modified_unix * 1000).toLocaleString()
              : '',
            speed: 1,
            path: f.path,
            engine: 'Saved take',
          })),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    getVoiceProfiles()
      .then((profs) => {
        // Demo fixtures only render in dev; production shows the real library.
        const visible = FIXTURES_ENABLED || isTauriEnvironment() ? profs : [];
        setProfiles(visible);
        if (visible.length > 0) {
          setSelectedVoiceId(visible[0].id);
          setBatchQueue((prev) =>
            prev.map((item) =>
              visible.some((p) => p.id === item.voiceId) ? item : { ...item, voiceId: visible[0].id }
            )
          );
        }
      })
      .catch(() => setNotice('Could not load voices.'));
  }, []);

  const handleRender = async () => {
    if (!promptText.trim()) return;
    setIsRendering(true);
    setNotice(null);

    const voice = profiles.find((p) => p.id === selectedVoiceId) || profiles[0];
    const voiceId = voice?.id || 'builtin-narrator';
    try {
      const report = await desktopTtsSynthesize(voiceId, promptText.trim(), speed);
      const newTake: TakeItem = {
        id: report.path,
        voiceName: voice?.name || voiceId,
        text: promptText.trim(),
        duration: +report.duration_secs.toFixed(2),
        timestamp: new Date().toLocaleTimeString(),
        speed,
        path: report.path,
        engine: report.engine,
      };
      setTakes((prev) => [newTake, ...prev]);
      setNotice(`Generated ${report.duration_secs.toFixed(2)}s WAV (${report.engine}) -> ${report.path}`);
    } catch (error) {
      setNotice(`Synthesis failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsRendering(false);
    }
  };

  const handleRunBatch = async () => {
    if (batchQueue.length === 0) return;
    setBatchRunning(true);
    setNotice(null);
    for (const item of batchQueue) {
      try {
        const res = await desktopTtsSynthesize(item.voiceId, item.text, speed);
        setBatchQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'done', outputPath: res.path } : q
          )
        );
      } catch {
        setBatchQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'error' } : q))
        );
      }
    }
    setBatchRunning(false);
    setNotice(`Batch completed for ${batchQueue.length} cue(s).`);
  };

  if (subtab === 'batch') {
    return (
      <div className="space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded bg-tile-purple text-purple">
              <Layers className="h-4 w-4" aria-hidden="true" />
            </span>
            <h1 className="text-[20px] font-semibold leading-7 text-fg">Queue</h1>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={handleRunBatch}
            disabled={batchRunning || batchQueue.length === 0}
            leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
          >
            {batchRunning ? 'Rendering…' : 'Render Batch'}
          </Button>
        </header>

        {notice && (
          <div className="rounded-md border border-border-strong bg-surface-2 p-3 font-mono text-[12px] text-sky-text">
            {notice}
          </div>
        )}

        <Card title="Lines" subtitle={`${batchQueue.length} queued`}>
          <div className="space-y-3">
            {batchQueue.length === 0 ? (
              <p className="text-[13px] text-muted">No cues queued.</p>
            ) : (
              <div className="space-y-2">
                {batchQueue.map((item, idx) => {
                  const voiceName =
                    profiles.find((p) => p.id === item.voiceId)?.name || item.voiceId;

                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface-2 p-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 font-mono text-[12px]">
                          <span className="text-muted">#{idx + 1}</span>
                          <span className="font-medium text-primary-text">{voiceName}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[12px] ${
                              item.status === 'done'
                                ? 'border-border-strong bg-chip-sky text-sky-text'
                                : item.status === 'error'
                                ? 'border-red bg-chip-red text-red-text'
                                : 'border-border bg-surface text-muted'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                        <div className="truncate text-[13px] text-fg">{item.text}</div>
                        {item.outputPath && (
                          <div className="truncate font-mono text-[12px] text-muted">
                            {item.outputPath}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setBatchQueue((prev) => prev.filter((q) => q.id !== item.id))}
                        className="rounded p-1 text-red-text hover:text-fg cursor-pointer"
                        title="Remove line"
                        aria-label="Remove line"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              {profiles.length === 0 ? (
                <p className="text-[13px] text-muted">No voices yet.</p>
              ) : (
                <>
                  <label className="sr-only" htmlFor="batch-voice">
                    Voice
                  </label>
                  <select
                    id="batch-voice"
                    value={selectedVoiceId}
                    onChange={(e) => setSelectedVoiceId(e.target.value)}
                    className="rounded-md border border-border bg-surface-2 px-3 py-1.5 text-[13px] text-fg"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    placeholder="Line to enqueue"
                    aria-label="Line to enqueue"
                    className="min-w-[240px] flex-1 rounded-md border border-border bg-surface-2 px-3 py-1.5 text-[13px] text-fg placeholder:text-faint"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => {
                      if (!batchText.trim()) return;
                      setBatchQueue((prev) => [
                        ...prev,
                        {
                          id: `b-${crypto.randomUUID()}`,
                          voiceId: selectedVoiceId || profiles[0]?.id || 'builtin-narrator',
                          text: batchText.trim(),
                          status: 'pending',
                        },
                      ]);
                      setBatchText('');
                    }}
                  >
                    Queue Line
                  </Button>
                </>
              )}
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded bg-tile-primary text-primary-text">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-[20px] font-semibold leading-7 text-fg">Generate</h1>
          <p className="mt-1 text-[13px] text-muted">Local synthesis, no cloud.</p>
        </div>
      </header>

      {notice && (
        <div className="rounded-md border border-border-strong bg-surface-2 p-3 font-mono text-[12px] text-sky-text">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <Card title="Prompt" subtitle="Text to synthesize">
            <div className="space-y-4">
              <div>
                <label className={LABEL_CLASS} htmlFor="generate-voice">
                  Voice
                </label>
                {profiles.length === 0 ? (
                  <p className="rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-muted">
                    No voices yet.
                  </p>
                ) : (
                  <select
                    id="generate-voice"
                    value={selectedVoiceId}
                    onChange={(e) => setSelectedVoiceId(e.target.value)}
                    className={FIELD_CLASS}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.kind} · {p.language})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className={LABEL_CLASS} htmlFor="generate-text">
                  Script
                </label>
                <textarea
                  id="generate-text"
                  rows={5}
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  placeholder="Narration script"
                  className="w-full resize-none rounded-md border border-border bg-surface-2 px-3 py-2.5 font-sans text-[13px] leading-relaxed text-fg placeholder:text-faint focus:border-primary focus:outline-none"
                />
                <div className="mt-1 flex items-center justify-between font-mono text-[12px] text-muted">
                  <span>
                    {promptText.length} characters ·{' '}
                    {promptText.split(/\s+/).filter(Boolean).length} words
                  </span>
                  <span>
                    Est. {(promptText.split(/\s+/).filter(Boolean).length * 0.35).toFixed(1)}s
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <Slider
                  label="Speed"
                  min={0.5}
                  max={1.5}
                  step={0.05}
                  value={speed}
                  onChange={setSpeed}
                  formatValue={(v) => `${v.toFixed(2)}x`}
                />
                <Slider
                  label="Pitch"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={pitch}
                  onChange={setPitch}
                  unit="st"
                />
              </div>

              <div className="flex justify-end border-t border-border pt-3">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleRender}
                  disabled={isRendering || !promptText.trim() || profiles.length === 0}
                  leftIcon={
                    isRendering ? (
                      <RotateCcw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                >
                  {isRendering ? 'Rendering…' : 'Render'}
                </Button>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-5">
          <Card title="Takes" subtitle={`${takes.length} rendered`}>
            {takes.length === 0 ? (
              <p className="text-[13px] text-muted">No takes yet.</p>
            ) : (
              <div className="max-h-[500px] space-y-3 overflow-y-auto pr-1">
                {takes.map((take) => (
                  <div
                    key={take.id}
                    className="space-y-2 rounded-md border border-border bg-surface-2 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-fg">
                          {take.voiceName}
                        </span>
                        <span className="flex items-center gap-1 font-mono text-[12px] text-muted">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          {take.timestamp}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="icon"
                          size="sm"
                          onClick={async () => {
                            if (!take.path) return;
                            setPlayingTakeId(take.id);
                            try {
                              await previewLoad(take.path);
                              await previewPlay();
                            } catch (error) {
                              setNotice(error instanceof Error ? error.message : 'Preview failed');
                              setPlayingTakeId(null);
                            }
                          }}
                          title="Preview take"
                          aria-label="Preview take"
                        >
                          {playingTakeId === take.id ? (
                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Play className="h-4 w-4" aria-hidden="true" />
                          )}
                        </Button>
                        <Button
                          variant="icon"
                          size="sm"
                          onClick={async () => {
                            if (!take.path) return;
                            try {
                              await timelineImportAudio(take.path);
                              setNotice(`Added ${take.voiceName} to the timeline.`);
                            } catch (error) {
                              setNotice(error instanceof Error ? error.message : 'Add to timeline failed');
                            }
                          }}
                          title="Add to timeline"
                          aria-label="Add take to timeline"
                        >
                          <ListPlus className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="icon"
                          size="sm"
                          onClick={async () => {
                            if (!take.path) return;
                            if (!isTauriEnvironment()) {
                              setNotice('Reveal in folder requires the desktop app.');
                              return;
                            }
                            try {
                              await revealItemInDir(take.path);
                            } catch (error) {
                              setNotice(
                                error instanceof Error ? error.message : 'Reveal failed',
                              );
                            }
                          }}
                          title="Reveal in folder"
                          aria-label={`Reveal ${take.voiceName} in folder`}
                        >
                          <FolderOpen className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="icon"
                          size="sm"
                          onClick={async () => {
                            if (!take.path) return;
                            try {
                              await deleteTake(take.path);
                              setTakes((prev) => prev.filter((t) => t.id !== take.id));
                            } catch (error) {
                              setNotice(error instanceof Error ? error.message : 'Delete failed');
                            }
                          }}
                          title="Delete take"
                          aria-label="Delete take"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    {take.text && (
                      <p className="text-[13px] text-muted italic">&ldquo;{take.text}&rdquo;</p>
                    )}
                    <div className="space-y-0.5 border-t border-border pt-2 font-mono text-[12px] text-muted">
                      <div>
                        Length: {take.duration}s · {take.speed}x · {take.engine || 'acoustic'}
                      </div>
                      {take.path && <div className="truncate">{take.path}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}