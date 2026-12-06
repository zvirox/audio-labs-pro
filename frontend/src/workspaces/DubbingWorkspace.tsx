/**
 * Audio Labs Pro - Dubbing Studio
 *
 * Video sync, four-stem isolation, ADR rate fitting and stream-copy remux.
 * Uses the locked Linear UI kit and tokens only.
 */

import { useState, useRef } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Input } from '../kit/Input';
import { separateStems, fitRate, remuxVideo } from '../ipc/client';
import type {
  StemSeparationReport,
  RateFitReport,
  RemuxReport,
} from '../ipc/types';
import { Film, Layers, SlidersHorizontal, Captions, Upload } from 'lucide-react';

export interface DubbingWorkspaceProps {
  subtab?: string;
}

/** Human-readable byte size for a picked file (real value, never a fixture). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DubbingWorkspace({ subtab }: DubbingWorkspaceProps) {
  const [mixedPath, setMixedPath] = useState('');
  const [stemDir, setStemDir] = useState('');
  const [stems, setStems] = useState<StemSeparationReport | null>(null);

  const [takePath, setTakePath] = useState('');
  const [targetDuration, setTargetDuration] = useState('');
  const [fitOutput, setFitOutput] = useState('');
  const [fitReport, setFitReport] = useState<RateFitReport | null>(null);

  const [videoPath, setVideoPath] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dubAudioPath, setDubAudioPath] = useState('');
  const [remuxOutput, setRemuxOutput] = useState('');
  const [subtitlePath, setSubtitlePath] = useState('');
  const [remuxReport, setRemuxReport] = useState<RemuxReport | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const message = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  const pickSourceFile = () => fileInputRef.current?.click();

  const loadSourceFile = (file: File) => {
    setSourceFile(file);
    setVideoPath(file.name);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) loadSourceFile(file);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) loadSourceFile(file);
  };

  const clearSourceFile = () => {
    setSourceFile(null);
    setVideoPath('');
  };

  const handleSeparate = async () => {
    if (!mixedPath.trim() || !stemDir.trim()) {
      setNotice('Set a mixed audio path and stem output directory first');
      return;
    }
    setBusy('stems');
    setNotice(null);
    try {
      setStems(
        await separateStems({
          audio_path: mixedPath.trim(),
          output_dir: stemDir.trim(),
        })
      );
    } catch (error) {
      setNotice(`Stem separation failed: ${message(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleFit = async () => {
    const target = Number(targetDuration);
    if (!takePath.trim() || !fitOutput.trim() || !Number.isFinite(target) || target <= 0) {
      setNotice('Set a take path, output path and positive target duration first');
      return;
    }
    setBusy('fit');
    setNotice(null);
    try {
      setFitReport(
        await fitRate({
          audio_path: takePath.trim(),
          target_duration_secs: target,
          output_path: fitOutput.trim(),
        })
      );
    } catch (error) {
      setNotice(`Rate fitting failed: ${message(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleRemux = async () => {
    if (!videoPath.trim() || !remuxOutput.trim()) {
      setNotice('Set a source video and output path first');
      return;
    }
    setBusy('remux');
    setNotice(null);
    try {
      setRemuxReport(
        await remuxVideo({
          video_path: videoPath.trim(),
          audio_path: dubAudioPath.trim() || null,
          output_path: remuxOutput.trim(),
          subtitle_path: subtitlePath.trim() || null,
        })
      );
    } catch (error) {
      setNotice(`Remux failed: ${message(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const visible = (key: string) => !subtab || subtab === key;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[20px] font-semibold leading-7 text-fg">Dubbing Studio</h2>
        <p className="mt-1 text-[13px] text-muted">
          Isolate stems, fit takes, remux cleanly.
        </p>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-surface-2 border border-strong text-amber text-[12px] font-mono">
          {notice}
        </div>
      )}

      {subtab === 'video_sync' && (
        <Card title="Source file">
          {sourceFile ? (
            <div className="space-y-4">
              <div className="p-3 rounded-lg bg-surface border border-border flex items-center gap-3">
                <Film className="w-5 h-5 text-muted shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] text-fg truncate">{sourceFile.name}</div>
                  <div className="text-[12px] font-mono text-muted">
                    {formatBytes(sourceFile.size)}
                  </div>
                </div>
              </div>
              <Input
                label="Source path"
                placeholder="/path/to/source.mp4"
                value={videoPath}
                onChange={(event) => setVideoPath(event.target.value)}
              />
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={pickSourceFile}>
                  Replace file
                </Button>
                <Button variant="ghost" size="sm" onClick={clearSourceFile}>
                  Clear
                </Button>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center gap-4 py-8 text-center rounded-lg border-2 border-dashed transition-colors ${
                isDragging ? 'border-strong bg-hover' : 'border-border'
              }`}
            >
              <Upload className="w-8 h-8 text-muted" />
              <p className="text-[13px] text-muted">Drop a video or audio file</p>
              <Button variant="secondary" size="sm" onClick={pickSourceFile}>
                Choose file
              </Button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,audio/*"
            onChange={handleFileChange}
            className="hidden"
          />
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {visible('stem_sep') && (
          <Card title="Stem Isolation" subtitle="Four-stem ONNX separation">
            <div className="space-y-4">
              <Input
                label="Mixed audio"
                placeholder="/path/to/mix.wav"
                value={mixedPath}
                onChange={(event) => setMixedPath(event.target.value)}
              />
              <Input
                label="Stem output directory"
                placeholder="/path/to/stems"
                value={stemDir}
                onChange={(event) => setStemDir(event.target.value)}
              />
              <Button
                variant="secondary"
                size="xs"
                onClick={handleSeparate}
                disabled={busy === 'stems'}
                leftIcon={<Layers className="w-4 h-4" />}
              >
                {busy === 'stems' ? 'Separating…' : 'Separate stems'}
              </Button>
              {stems && (
                <div className="space-y-2 pt-2 border-t border-border">
                  <div className="font-mono text-[12px] text-muted">
                    {stems.sample_rate} Hz · 4 stems
                  </div>
                  {stems.stems.map((stem) => (
                    <div
                      key={stem.name}
                      className="p-2 rounded-lg bg-surface-2 border border-border flex items-center justify-between gap-2"
                    >
                      <span className="font-medium text-fg text-[13px]">{stem.name}</span>
                      <span
                        className="font-mono text-[12px] text-muted truncate"
                        title={stem.path}
                      >
                        {stem.path}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        )}

        {visible('adr') && (
          <Card title="ADR Dialog Fitting" subtitle="Match takes to dialogue cues">
            <div className="space-y-4">
              <Input
                label="Rendered take"
                placeholder="/path/to/take.wav"
                value={takePath}
                onChange={(event) => setTakePath(event.target.value)}
              />
              <Input
                label="Target window (seconds)"
                placeholder="3.2"
                value={targetDuration}
                onChange={(event) => setTargetDuration(event.target.value)}
              />
              <Input
                label="Fitted output"
                placeholder="/path/to/fitted.wav"
                value={fitOutput}
                onChange={(event) => setFitOutput(event.target.value)}
              />
              <Button
                variant="secondary"
                size="xs"
                onClick={handleFit}
                disabled={busy === 'fit'}
                leftIcon={<SlidersHorizontal className="w-4 h-4" />}
              >
                {busy === 'fit' ? 'Fitting…' : 'Fit take'}
              </Button>
              {fitReport && (
                <div className="pt-2 border-t border-border font-mono text-[12px] text-muted space-y-1">
                  <div>
                    target {fitReport.plan.target_duration_secs.toFixed(2)}s · result {fitReport.duration_secs.toFixed(2)}s
                  </div>
                  <div>
                    speed {fitReport.plan.recommended_speed.toFixed(2)}x · stretch {fitReport.plan.stretch_ratio.toFixed(2)}x
                  </div>
                  <div>
                    {fitReport.plan.within_tts_range ? 'TTS range' : 'WSOLA required'}
                  </div>
                  <div className="truncate" title={fitReport.path}>{fitReport.path}</div>
                </div>
              )}
            </div>
          </Card>
        )}

        {visible('burn_in') && (
          <Card title="Subtitles & Remux" subtitle="Stream-copy video with dubbed audio">
            <div className="space-y-4">
              <Input
                label="Source video"
                placeholder="/path/to/source.mp4"
                value={videoPath}
                onChange={(event) => setVideoPath(event.target.value)}
              />
              <Input
                label="Dubbed audio (optional)"
                placeholder="/path/to/dub.wav"
                value={dubAudioPath}
                onChange={(event) => setDubAudioPath(event.target.value)}
              />
              <Input
                label="Subtitle side file (optional)"
                placeholder="/path/to/subtitles.srt"
                value={subtitlePath}
                onChange={(event) => setSubtitlePath(event.target.value)}
              />
              <Input
                label="Output video"
                placeholder="/path/to/dubbed.mp4"
                value={remuxOutput}
                onChange={(event) => setRemuxOutput(event.target.value)}
              />
              <Button
                variant="secondary"
                size="xs"
                onClick={handleRemux}
                disabled={busy === 'remux'}
                leftIcon={<Captions className="w-4 h-4" />}
              >
                {busy === 'remux' ? 'Remuxing…' : 'Remux'}
              </Button>
              {remuxReport && (
                <div className="pt-2 border-t border-border font-mono text-[12px] text-muted space-y-1">
                  <div>
                    {remuxReport.video_stream_copied ? 'video copied' : 'video re-encoded'} · {remuxReport.audio_codec} audio
                  </div>
                  <div className="truncate" title={remuxReport.output_path}>{remuxReport.output_path}</div>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}