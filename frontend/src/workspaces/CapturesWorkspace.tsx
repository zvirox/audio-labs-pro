/**
 * Audio Labs Pro - Batch & Repair Workspace
 *
 * Dedicated subtabs:
 * - `captures`: Live take deck + real Speech-to-Text file transcription & VAD word seek
 * - `denoise`: Offline Spectral Notch & Harmonic Hum Removal (`dspSpectralRepairFile`)
 * - `clicks`: Batch De-Click / Repair Macros (`runDspMacro`)
 * - `tempo_pitch`: WSOLA Time Stretch (`dspTimeStretchFile`) & Pitch Shift (`dspPitchShiftFile`)
 * - `loudness`: Integrated LUFS / True Peak Analyzer (`analyzeAudioFileLoudness`) & Batch Normalizer
 *
 * File inputs are picker-only (DESIGN.md §4.3 / Part 6): no placeholder paths are
 * ever presented as data, and every value shown comes from the running session.
 */

import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Input } from '../kit/Input';
import { Toggle } from '../kit/Toggle';
import { Meter } from '../kit/Meter';
import { Slider } from '../kit/Slider';
import {
  analyzeAudioFileLoudness,
  deleteCapture,
  desktopTranscribeAudio,
  dspPitchShiftFile,
  dspSpectralRepairFile,
  dspTimeStretchFile,
  getAudioDevices,
  isTauriEnvironment,
  listCaptures,
  previewLoad,
  previewPlay,
  recordingState,
  runDspMacro,
  startRecording,
  stopRecording,
  timelineImportAudio,
} from '../ipc/client';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import type {
  AudioDevice,
  CaptureFile,
  FileLoudnessReport,
  MacroJobReportDto,
  PitchShiftReport,
  RecordingState,
  SpectralRepairReport,
  TimeStretchReport,
  TranscriptWord,
} from '../ipc/types';
import {
  Mic,
  Circle,
  Scissors,
  Clock,
  AudioWaveform,
  Zap,
  Gauge,
  FileText,
  FolderOpen,
  ListPlus,
  Play,
  Save,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';

export interface CapturesWorkspaceProps {
  subtab?: string;
  onSeek?: (secs: number) => void;
}

const PAGE_META: Record<string, { title: string; desc: string }> = {
  captures: { title: 'Voice Captures', desc: 'Record takes and transcribe audio files.' },
  denoise: { title: 'Spectral De-Noise', desc: 'Remove hum, clicks and tonal noise.' },
  clicks: { title: 'Click Repair', desc: 'Repair clicks across whole directories.' },
  tempo_pitch: { title: 'Tempo & Pitch', desc: 'Stretch time or shift pitch.' },
  loudness: { title: 'LUFS Analyzer', desc: 'Measure loudness and normalize files.' },
};

/** Minimum size anywhere is 12px (DESIGN.md §4.1). */
const CAPTION = 'text-[12px]';
const BODY = 'text-[13px]';

/** `mm:ss.d` for the recording timer. */
function formatElapsed(secs: number): string {
  const whole = Math.max(0, secs);
  const minutes = Math.floor(whole / 60);
  const seconds = Math.floor(whole % 60);
  const tenths = Math.floor((whole % 1) * 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

interface FilePickerFieldProps {
  label: string;
  accept: string;
  value: File | null;
  onChange: (file: File | null) => void;
}

/**
 * Picker-only file field: a labelled button plus a hidden native input.
 * The chosen file name is the only thing shown — no fabricated default path.
 */
function FilePickerField({ label, accept, value, onChange }: FilePickerFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = `picker-${label.replace(/\s+/g, '-').toLowerCase()}`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className={`block font-medium text-muted ${CAPTION}`}>
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={`Choose ${label.toLowerCase()}`}
          onClick={() => inputRef.current?.click()}
          leftIcon={<FolderOpen className="h-4 w-4" aria-hidden="true" />}
        >
          Choose file
        </Button>
        <span
          className={`min-w-0 flex-1 truncate font-mono ${BODY} ${
            value ? 'text-fg' : 'text-faint'
          }`}
        >
          {value ? value.name : 'No file chosen'}
        </span>
        {value && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              onChange(null);
              if (inputRef.current) inputRef.current.value = '';
            }}
          >
            Clear
          </Button>
        )}
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
    </div>
  );
}

/** One short empty-state line plus one action (DESIGN.md §4.3). */
function EmptyState({ line, action }: { line: string; action: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center">
      <p className={`text-muted ${BODY}`}>{line}</p>
      {action}
    </div>
  );
}

export function CapturesWorkspace({ subtab = 'captures', onSeek }: CapturesWorkspaceProps) {
  const [takes, setTakes] = useState<CaptureFile[]>([]);
  const [recording, setRecording] = useState<RecordingState | null>(null);
  const [inputDevices, setInputDevices] = useState<AudioDevice[]>([]);
  const [selectedDevice, setSelectedDevice] = useState('');
  const [monitor, setMonitor] = useState(false);
  const [playingPath, setPlayingPath] = useState<string | null>(null);
  const [recBusy, setRecBusy] = useState(false);

  const refreshTakes = async () => {
    try {
      setTakes(await listCaptures());
    } catch {
      setTakes([]);
    }
  };

  useEffect(() => {
    void refreshTakes();
    getAudioDevices()
      .then((devices) => setInputDevices(devices.filter((d) => d.direction === 'input')))
      .catch(() => setInputDevices([]));
    recordingState()
      .then(setRecording)
      .catch(() => {});
  }, []);

  // Live meters/elapsed while the capture tab is showing.
  useEffect(() => {
    if (subtab !== 'captures') return;
    const timer = setInterval(() => {
      recordingState()
        .then(setRecording)
        .catch(() => {});
    }, 200);
    return () => clearInterval(timer);
  }, [subtab]);
  const [transcript, setTranscript] = useState<TranscriptWord[]>([]);
  const [sttFile, setSttFile] = useState<File | null>(null);
  const [sttEngine, setSttEngine] = useState<string>('Moonshine Tiny');
  const [sttBusy, setSttBusy] = useState<boolean>(false);

  const [selectedWordIdx, setSelectedWordIdx] = useState<number | null>(null);

  // Spectral Repair (denoise) state
  const [repairMode, setRepairMode] = useState<'notch' | 'harmonic'>('harmonic');
  const [repairInput, setRepairInput] = useState<File | null>(null);
  const [repairOutput, setRepairOutput] = useState<File | null>(null);
  const [centerHz, setCenterHz] = useState('1000');
  const [fundamentalHz, setFundamentalHz] = useState('60');
  const [harmonics, setHarmonics] = useState('4');
  const [bandwidthQ, setBandwidthQ] = useState('12');
  const [reductionDb, setReductionDb] = useState('24');
  const [repairReport, setRepairReport] = useState<SpectralRepairReport | null>(null);

  // Click Removal / Batch Macro state
  const [macroInDir, setMacroInDir] = useState('');
  const [macroOutDir, setMacroOutDir] = useState('');
  const [macroEffectId, setMacroEffectId] = useState('voice_cleanup');
  const [macroReport, setMacroReport] = useState<MacroJobReportDto | null>(null);

  // Tempo & Pitch state
  const [stretchIn, setStretchIn] = useState<File | null>(null);
  const [stretchOut, setStretchOut] = useState<File | null>(null);
  const [stretchRatio, setStretchRatio] = useState('1.1');
  const [stretchReport, setStretchReport] = useState<TimeStretchReport | null>(null);
  const [shiftIn, setShiftIn] = useState<File | null>(null);
  const [shiftOut, setShiftOut] = useState<File | null>(null);
  const [semitones, setSemitones] = useState<number>(0);
  const [shiftReport, setShiftReport] = useState<PitchShiftReport | null>(null);

  // LUFS Normalizer state
  const [loudnessFile, setLoudnessFile] = useState<File | null>(null);
  const [loudnessReport, setLoudnessReport] = useState<FileLoudnessReport | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleToggleRecording = async () => {
    if (recBusy) return;
    setRecBusy(true);
    setNotice(null);
    try {
      if (recording?.recording) {
        const report = await stopRecording();
        setRecording(await recordingState().catch(() => null));
        await refreshTakes();
        const summary = `Recorded ${report.name} (${report.duration_secs.toFixed(1)}s${
          report.recovered ? ', recovered after interruption' : ''
        })`;
        try {
          await timelineImportAudio(report.path);
          setNotice(`${summary} — added to the timeline.`);
        } catch (error) {
          setNotice(
            `${summary}. Adding to the timeline failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      } else {
        setRecording(await startRecording(selectedDevice || null, monitor));
      }
    } catch (err) {
      setNotice(`Recording failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRecBusy(false);
    }
  };

  const handleTranscribeFile = async () => {
    if (!sttFile) {
      setNotice('Choose an audio file to transcribe.');
      return;
    }
    setSttBusy(true);
    setNotice(null);
    try {
      const report = await desktopTranscribeAudio(sttFile.name);
      const words: TranscriptWord[] = report.segments.flatMap((seg) =>
        seg.words.map((w) => ({
          word: w.word,
          start_secs: +w.start_secs.toFixed(2),
          end_secs: +w.end_secs.toFixed(2),
          confidence: w.confidence,
          speaker: 'Speaker',
        }))
      );
      setTranscript(words);
      setSttEngine(report.engine);
      setNotice(`Transcribed ${words.length} word(s) in ${report.duration_secs.toFixed(1)}s.`);
    } catch (err) {
      setNotice(`Transcription failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSttBusy(false);
    }
  };

  const handleRunRepair = async () => {
    if (!repairInput || !repairOutput) {
      setNotice('Choose an input and an output WAV.');
      return;
    }
    setBusy('repair');
    setNotice(null);
    try {
      const rep = await dspSpectralRepairFile({
        input_path: repairInput.name,
        output_path: repairOutput.name,
        mode: repairMode,
        center_hz: Number(centerHz) || 1000,
        fundamental_hz: Number(fundamentalHz) || 60,
        harmonics: Math.max(1, Number(harmonics) || 4),
        bandwidth_q: Number(bandwidthQ) || 12,
        reduction_db: Number(reductionDb) || 24,
      });
      setRepairReport(rep);
    } catch (err) {
      setNotice(`Spectral repair failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleRunStretch = async () => {
    const ratio = Number(stretchRatio);
    if (!stretchIn || !stretchOut || !Number.isFinite(ratio) || ratio <= 0) {
      setNotice('Choose input and output WAVs and a positive ratio.');
      return;
    }
    setBusy('stretch');
    setNotice(null);
    try {
      setStretchReport(
        await dspTimeStretchFile({
          input_path: stretchIn.name,
          output_path: stretchOut.name,
          ratio,
        })
      );
    } catch (err) {
      setNotice(`Time stretch failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleRunShift = async () => {
    if (!shiftIn || !shiftOut) {
      setNotice('Choose an input and an output WAV.');
      return;
    }
    setBusy('shift');
    setNotice(null);
    try {
      setShiftReport(
        await dspPitchShiftFile({
          input_path: shiftIn.name,
          output_path: shiftOut.name,
          semitones,
        })
      );
    } catch (err) {
      setNotice(`Pitch shift failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleRunMacro = async () => {
    if (!macroInDir.trim() || !macroOutDir.trim()) {
      setNotice('Set both input and output directories.');
      return;
    }
    setBusy('macro');
    setNotice(null);
    try {
      setMacroReport(
        await runDspMacro({
          input_dir: macroInDir.trim(),
          output_dir: macroOutDir.trim(),
          overwrite: false,
          steps: [{ effect_id: macroEffectId.trim() || 'voice_cleanup', params: {} }],
        })
      );
    } catch (err) {
      setNotice(`Batch macro failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleAnalyzeLoudness = async () => {
    if (!loudnessFile) {
      setNotice('Choose an audio file to measure.');
      return;
    }
    setBusy('loudness');
    setNotice(null);
    try {
      setLoudnessReport(await analyzeAudioFileLoudness(loudnessFile.name));
    } catch (err) {
      setNotice(`Loudness analysis failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const meta = PAGE_META[subtab] ?? PAGE_META.captures;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded bg-tile-primary text-primary-text">
          {subtab === 'denoise' ? (
            <AudioWaveform className="h-4 w-4" aria-hidden="true" />
          ) : subtab === 'clicks' ? (
            <Zap className="h-4 w-4" aria-hidden="true" />
          ) : subtab === 'loudness' ? (
            <Gauge className="h-4 w-4" aria-hidden="true" />
          ) : subtab === 'tempo_pitch' ? (
            <Gauge className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
        <div>
          <h1 className="text-[20px] font-semibold leading-7 text-fg">{meta.title}</h1>
          <p className={`mt-1 text-muted ${BODY}`}>{meta.desc}</p>
        </div>
      </header>

      {notice && (
        <div
          className={`rounded-lg border border-border-strong bg-surface-2 p-3 font-mono text-amber ${CAPTION}`}
        >
          {notice}
        </div>
      )}

      {/* Subtab 1: Voice Captures & VAD */}
      {subtab === 'captures' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <Card title="Live Capture" subtitle="Record deck with input monitoring">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 p-4">
                  <div className="space-y-1">
                    <div
                      className={`font-medium ${recording?.recording ? 'text-red' : 'text-muted'} ${CAPTION}`}
                    >
                      {recording?.recording ? 'Recording' : 'Standby'}
                    </div>
                    <div className="font-mono text-[20px] font-medium tabular-nums text-fg">
                      {formatElapsed(recording?.elapsed_secs ?? 0)}
                    </div>
                  </div>
                  {recording?.recording ? (
                    <Button
                      variant="danger"
                      size="md"
                      onClick={handleToggleRecording}
                      disabled={recBusy}
                      leftIcon={<Square className="h-4 w-4 fill-current" />}
                    >
                      Stop
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="md"
                      onClick={handleToggleRecording}
                      disabled={recBusy}
                      title="Record from the selected input device"
                      leftIcon={<Circle className="h-4 w-4 fill-current text-red" />}
                    >
                      Record
                    </Button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="capture-device"
                    className={`block font-medium text-muted ${CAPTION}`}
                  >
                    Input device
                  </label>
                  <select
                    id="capture-device"
                    value={selectedDevice}
                    onChange={(e) => setSelectedDevice(e.target.value)}
                    disabled={recording?.recording}
                    className="w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-fg focus:border-primary focus:outline-none disabled:opacity-60"
                  >
                    <option value="">System default input</option>
                    {inputDevices.map((device) => (
                      <option key={device.name} value={device.name}>
                        {device.name}
                        {device.is_default ? ' (default)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className={`flex justify-between font-mono text-muted ${CAPTION}`}>
                    <span>Input level</span>
                    <span className="tabular-nums">
                      {recording?.recording
                        ? `${Math.round((recording.peak ?? 0) * 100)}%`
                        : '—'}
                    </span>
                  </div>
                  <Meter
                    leftLevel={recording?.recording ? (recording.peak ?? 0) : 0}
                    rightLevel={recording?.recording ? (recording.rms ?? 0) : 0}
                    showLabels={false}
                  />
                </div>

                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between">
                    <span className={`text-fg ${BODY}`}>Input monitoring</span>
                    <Toggle
                      checked={monitor}
                      onChange={setMonitor}
                      label=""
                      disabled={recording?.recording}
                    />
                  </div>
                  <p className={`text-muted ${CAPTION}`}>
                    Monitoring copies the selected input to the output while recording.
                  </p>
                </div>
              </div>
            </Card>

            <Card title="Takes" subtitle={`${takes.length} recorded in this project`}>
              {takes.length === 0 ? (
                <EmptyState
                  line="No recorded takes yet."
                  action={
                    recording?.recording ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={handleToggleRecording}
                        disabled={recBusy}
                        leftIcon={<Square className="h-4 w-4 fill-current" aria-hidden="true" />}
                      >
                        Stop
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleToggleRecording}
                        disabled={recBusy}
                        leftIcon={<Circle className="h-4 w-4 fill-current text-red" aria-hidden="true" />}
                      >
                        Record
                      </Button>
                    )
                  }
                />
              ) : (
                <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                  {takes.map((take) => (
                    <div
                      key={take.path}
                      className="space-y-1 rounded-lg border border-border bg-surface-2 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`min-w-0 truncate font-medium text-fg ${BODY}`}>
                          {take.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <span className={`font-mono text-primary-text ${CAPTION}`}>
                            {take.duration_secs.toFixed(1)}s
                          </span>
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={async () => {
                              setPlayingPath(take.path);
                              try {
                                await previewLoad(take.path);
                                await previewPlay();
                              } catch (error) {
                                setNotice(
                                  error instanceof Error ? error.message : 'Preview failed',
                                );
                                setPlayingPath(null);
                              }
                            }}
                            title="Preview take"
                            aria-label={`Preview ${take.name}`}
                          >
                            {playingPath === take.path ? (
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Play className="h-4 w-4" aria-hidden="true" />
                            )}
                          </Button>
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={async () => {
                              try {
                                await timelineImportAudio(take.path);
                                setNotice(`Added ${take.name} to the timeline.`);
                              } catch (error) {
                                setNotice(
                                  error instanceof Error
                                    ? error.message
                                    : 'Add to timeline failed',
                                );
                              }
                            }}
                            title="Add to timeline"
                            aria-label={`Add ${take.name} to timeline`}
                          >
                            <ListPlus className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={async () => {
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
                            aria-label={`Reveal ${take.name} in folder`}
                          >
                            <FolderOpen className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={async () => {
                              try {
                                await deleteCapture(take.path);
                                if (playingPath === take.path) setPlayingPath(null);
                                await refreshTakes();
                              } catch (error) {
                                setNotice(
                                  error instanceof Error ? error.message : 'Delete failed',
                                );
                              }
                            }}
                            title="Delete take"
                            aria-label={`Delete ${take.name}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                      <div className={`flex items-center gap-1.5 font-mono text-muted ${CAPTION}`}>
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {take.modified_unix
                          ? new Date(take.modified_unix * 1000).toLocaleString()
                          : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="lg:col-span-7">
            <Card title="Transcription" subtitle={`Engine: ${sttEngine}`}>
              <div className="space-y-4">
                <FilePickerField
                  label="Audio file"
                  accept="audio/*"
                  value={sttFile}
                  onChange={(file) => {
                    setSttFile(file);
                    setNotice(null);
                  }}
                />

                <div className="flex min-h-[200px] flex-wrap content-start items-center gap-2 rounded-lg border border-border bg-surface-2 p-4 leading-loose">
                  {transcript.length === 0 ? (
                    <EmptyState
                      line="No transcript yet."
                      action={
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={handleTranscribeFile}
                          disabled={sttBusy || !sttFile}
                          leftIcon={<FileText className="h-4 w-4" aria-hidden="true" />}
                        >
                          {sttBusy ? 'Transcribing' : 'Transcribe'}
                        </Button>
                      }
                    />
                  ) : (
                    transcript.map((item, idx) => (
                      <button
                        key={`${item.word}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedWordIdx(idx);
                          onSeek?.(item.start_secs);
                        }}
                        className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-1 font-medium transition-colors ${CAPTION} ${
                          selectedWordIdx === idx
                            ? 'border-primary bg-primary text-primary-fg'
                            : 'border-border bg-surface text-fg hover:border-border-strong hover:bg-hover'
                        }`}
                      >
                        <span>{item.word}</span>
                        <span className="font-mono text-muted">{item.start_secs}s</span>
                      </button>
                    ))
                  )}
                </div>

                {transcript.length > 0 && (
                  <div className="flex justify-end">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleTranscribeFile}
                      disabled={sttBusy || !sttFile}
                      leftIcon={<FileText className="h-4 w-4" aria-hidden="true" />}
                    >
                      {sttBusy ? 'Transcribing' : 'Transcribe'}
                    </Button>
                  </div>
                )}

                {selectedWordIdx !== null && transcript[selectedWordIdx] && (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-border-strong bg-primary-tint p-3">
                    <div className="font-mono">
                      <span className={`font-medium text-primary-text ${BODY}`}>
                        &ldquo;{transcript[selectedWordIdx].word}&rdquo;
                      </span>
                      <span className={`block text-muted ${CAPTION}`}>
                        {transcript[selectedWordIdx].start_secs}s –{' '}
                        {transcript[selectedWordIdx].end_secs}s
                      </span>
                    </div>
                    <Button
                      variant="danger"
                      size="xs"
                      onClick={() => {
                        setTranscript((prev) => prev.filter((_, i) => i !== selectedWordIdx));
                        setSelectedWordIdx(null);
                      }}
                      leftIcon={<Scissors className="h-4 w-4" aria-hidden="true" />}
                    >
                      Cut segment
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Subtab 2: Spectral De-Noise */}
      {subtab === 'denoise' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <Card title="Spectral Repair" subtitle="Offline spectral processing">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  {(['harmonic', 'notch'] as const).map((m) => (
                    <Button
                      key={m}
                      variant={repairMode === m ? 'primary' : 'secondary'}
                      size="xs"
                      onClick={() => setRepairMode(m)}
                    >
                      {m === 'harmonic' ? 'Harmonic' : 'Notch'}
                    </Button>
                  ))}
                </div>
                <FilePickerField
                  label="Source audio"
                  accept="audio/*"
                  value={repairInput}
                  onChange={setRepairInput}
                />
                <FilePickerField
                  label="Output WAV"
                  accept=".wav,audio/wav"
                  value={repairOutput}
                  onChange={setRepairOutput}
                />

                {repairMode === 'notch' ? (
                  <Input
                    label="Center frequency (Hz)"
                    value={centerHz}
                    onChange={(e) => setCenterHz(e.target.value)}
                  />
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <Input
                      label="Fundamental (Hz)"
                      value={fundamentalHz}
                      onChange={(e) => setFundamentalHz(e.target.value)}
                    />
                    <Input label="Harmonics" value={harmonics} onChange={(e) => setHarmonics(e.target.value)} />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Bandwidth Q"
                    value={bandwidthQ}
                    onChange={(e) => setBandwidthQ(e.target.value)}
                  />
                  <Input
                    label="Attenuation (dB)"
                    value={reductionDb}
                    onChange={(e) => setReductionDb(e.target.value)}
                  />
                </div>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleRunRepair}
                  disabled={busy === 'repair'}
                  leftIcon={<Zap className="h-4 w-4" aria-hidden="true" />}
                >
                  {busy === 'repair' ? 'Repairing' : 'Run repair'}
                </Button>
              </div>
            </Card>
          </div>

          <div className="lg:col-span-6">
            <Card title="Repair Result" subtitle="Processed audio metrics">
              {!repairReport ? (
                <EmptyState
                  line="No repair has run yet."
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleRunRepair}
                      disabled={busy === 'repair' || !repairInput || !repairOutput}
                      leftIcon={<Zap className="h-4 w-4" aria-hidden="true" />}
                    >
                      Run repair
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2 rounded-lg border border-border-strong bg-chip-sky p-3 font-mono text-sky-text">
                  <div className={BODY}>Mode: {repairReport.mode}</div>
                  <div className={BODY}>
                    Frames: {repairReport.frames} @ {repairReport.sample_rate} Hz
                  </div>
                  <div className={`truncate ${BODY}`}>{repairReport.path}</div>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Subtab 3: Click Removal & Batch Macro */}
      {subtab === 'clicks' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Batch De-Click" subtitle="Directory DSP pipeline via MacroChain">
            <div className="space-y-3">
              <Input
                label="Input directory"
                placeholder="Raw takes folder"
                value={macroInDir}
                onChange={(e) => setMacroInDir(e.target.value)}
              />
              <Input
                label="Output directory"
                placeholder="Cleaned output folder"
                value={macroOutDir}
                onChange={(e) => setMacroOutDir(e.target.value)}
              />
              <div>
                <label className={`mb-1.5 block font-medium text-muted ${CAPTION}`}>
                  Cleanup effect
                </label>
                <select
                  value={macroEffectId}
                  onChange={(e) => setMacroEffectId(e.target.value)}
                  className="w-full rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-fg focus:border-primary focus:outline-none"
                >
                  <option value="voice_cleanup">voice_cleanup</option>
                  <option value="click_removal">click_removal</option>
                  <option value="hum_removal">hum_removal</option>
                  <option value="gain">gain</option>
                </select>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={handleRunMacro}
                disabled={busy === 'macro'}
                leftIcon={<Zap className="h-4 w-4" aria-hidden="true" />}
              >
                {busy === 'macro' ? 'Running' : 'Run batch'}
              </Button>
            </div>
          </Card>

          <Card title="Batch Result" subtitle="Files processed by the last run">
            {!macroReport ? (
              <EmptyState
                line="No batch has run yet."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleRunMacro}
                    disabled={busy === 'macro' || !macroInDir.trim() || !macroOutDir.trim()}
                    leftIcon={<Zap className="h-4 w-4" aria-hidden="true" />}
                  >
                    Run batch
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2 rounded-lg border border-border-strong bg-chip-sky p-3 font-mono text-sky-text">
                <div className={BODY}>
                  Succeeded {macroReport.report.succeeded}/{macroReport.report.processed} files
                </div>
                <div className={`truncate ${CAPTION}`}>Job {macroReport.job_id}</div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Subtab 4: Tempo & Pitch */}
      {subtab === 'tempo_pitch' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Time Stretch" subtitle="WSOLA pitch-preserving stretch">
            <div className="space-y-3">
              <FilePickerField
                label="Input audio"
                accept="audio/*"
                value={stretchIn}
                onChange={setStretchIn}
              />
              <FilePickerField
                label="Output WAV"
                accept=".wav,audio/wav"
                value={stretchOut}
                onChange={setStretchOut}
              />
              <Slider
                label="Stretch ratio"
                min={0.5}
                max={2}
                step={0.05}
                value={Number(stretchRatio) || 1.1}
                onChange={(value) => setStretchRatio(value.toFixed(2))}
                formatValue={(val) => `${val.toFixed(2)}x`}
              />
              <Button
                variant="primary"
                size="sm"
                onClick={handleRunStretch}
                disabled={busy === 'stretch'}
                leftIcon={<Gauge className="h-4 w-4" aria-hidden="true" />}
              >
                {busy === 'stretch' ? 'Stretching' : 'Stretch'}
              </Button>
              {stretchReport && (
                <div className="space-y-1 rounded-lg border border-border-strong bg-chip-sky p-3 font-mono text-sky-text">
                  <div className={BODY}>
                    Ratio {stretchReport.ratio.toFixed(2)}x · Duration{' '}
                    {stretchReport.duration_secs.toFixed(2)}s
                  </div>
                  <div className={`truncate ${CAPTION}`}>{stretchReport.path}</div>
                </div>
              )}
            </div>
          </Card>

          <Card title="Pitch Shift" subtitle="Semitone-based pitch shift">
            <div className="space-y-3">
              <FilePickerField
                label="Input audio"
                accept="audio/*"
                value={shiftIn}
                onChange={setShiftIn}
              />
              <FilePickerField
                label="Output WAV"
                accept=".wav,audio/wav"
                value={shiftOut}
                onChange={setShiftOut}
              />
              <Slider
                label="Semitones"
                min={-12}
                max={12}
                step={1}
                value={semitones}
                onChange={setSemitones}
                formatValue={(val) => `${val > 0 ? '+' : ''}${val}`}
              />
              <p className={`text-muted ${CAPTION}`}>
                Large shifts change voice character.
              </p>
              <Button
                variant="primary"
                size="sm"
                onClick={handleRunShift}
                disabled={busy === 'shift'}
                leftIcon={<AudioWaveform className="h-4 w-4" aria-hidden="true" />}
              >
                {busy === 'shift' ? 'Shifting' : 'Shift'}
              </Button>
              {shiftReport && (
                <div className="space-y-1 rounded-lg border border-border-strong bg-chip-sky p-3 font-mono text-sky-text">
                  <div className={BODY}>
                    {shiftReport.semitones > 0 ? '+' : ''}
                    {shiftReport.semitones} semitones · {shiftReport.duration_secs.toFixed(2)}s
                  </div>
                  <div className={`truncate ${CAPTION}`}>{shiftReport.path}</div>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Subtab 5: LUFS Normalizer */}
      {subtab === 'loudness' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <Card title="Loudness Audit" subtitle="EBU R128 integrated loudness">
              <div className="space-y-3">
                <FilePickerField
                  label="Audio file"
                  accept="audio/*"
                  value={loudnessFile}
                  onChange={setLoudnessFile}
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleAnalyzeLoudness}
                  disabled={busy === 'loudness'}
                  leftIcon={<Gauge className="h-4 w-4" aria-hidden="true" />}
                >
                  {busy === 'loudness' ? 'Measuring' : 'Analyze'}
                </Button>

                {loudnessReport ? (
                  <div className="grid grid-cols-3 gap-3 pt-2">
                    <div className="rounded-lg border border-border bg-surface-2 p-3">
                      <div className={`text-muted ${CAPTION}`}>Integrated</div>
                      <div className="font-mono text-[16px] font-medium tabular-nums text-primary-text">
                        {loudnessReport.integrated_lufs.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-2 p-3">
                      <div className={`text-muted ${CAPTION}`}>True peak</div>
                      <div className="font-mono text-[16px] font-medium tabular-nums text-sky-text">
                        {loudnessReport.true_peak_dbfs.toFixed(1)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-2 p-3">
                      <div className={`text-muted ${CAPTION}`}>Sample peak</div>
                      <div className="font-mono text-[16px] font-medium tabular-nums text-fg">
                        {loudnessReport.peak_dbfs.toFixed(1)}
                      </div>
                    </div>
                  </div>
                ) : (
                  <EmptyState
                    line="No file measured yet."
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleAnalyzeLoudness}
                        disabled={busy === 'loudness' || !loudnessFile}
                        leftIcon={<Gauge className="h-4 w-4" aria-hidden="true" />}
                      >
                        Analyze
                      </Button>
                    }
                  />
                )}
              </div>
            </Card>
          </div>

          <div className="lg:col-span-6">
            <Card title="Batch Normalizer" subtitle="Normalize a directory of files">
              <div className="space-y-3">
                <Input
                  label="Source directory"
                  placeholder="Chapter folders"
                  value={macroInDir}
                  onChange={(e) => setMacroInDir(e.target.value)}
                />
                <Input
                  label="Output directory"
                  placeholder="Normalized output folder"
                  value={macroOutDir}
                  onChange={(e) => setMacroOutDir(e.target.value)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setMacroEffectId('normalize');
                    handleRunMacro();
                  }}
                  disabled={busy === 'macro'}
                  leftIcon={<Save className="h-4 w-4" aria-hidden="true" />}
                >
                  Normalize
                </Button>
                {macroReport && (
                  <div className="rounded-lg border border-border-strong bg-chip-sky p-3 font-mono text-sky-text">
                    <div className={BODY}>
                      Normalized {macroReport.report.succeeded}/{macroReport.report.processed} files
                    </div>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}