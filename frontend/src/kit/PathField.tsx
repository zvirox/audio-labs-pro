import { useState } from 'react';
import { FolderOpen, FileAudio, FileVideo, FileImage, FileText } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { Button } from './Button';
import { Input } from './Input';

export type PathFieldKind =
  | 'audio-in'
  | 'video-in'
  | 'image-in'
  | 'subtitle-in'
  | 'directory'
  | 'save';

interface PathFieldProps {
  label: string;
  value: string;
  onChange: (path: string) => void;
  kind: PathFieldKind;
  /** File extension for `save` picks (e.g. `wav`, `mp4`, `srt`). */
  saveExtension?: string;
  /** Optional hint shown under the field (never an example value). */
  hint?: string;
}

const IN_FILTERS: Record<string, { name: string; extensions: string[] }> = {
  'audio-in': { name: 'Audio', extensions: ['wav', 'flac', 'ogg', 'mp3', 'm4a'] },
  'video-in': { name: 'Video', extensions: ['mp4', 'mov', 'mkv', 'webm'] },
  'image-in': { name: 'Image', extensions: ['jpg', 'jpeg', 'png'] },
  'subtitle-in': { name: 'Subtitles', extensions: ['srt', 'vtt'] },
  directory: { name: 'Folder', extensions: [] },
};

const BUTTON_LABEL: Record<PathFieldKind, string> = {
  'audio-in': 'Choose audio',
  'video-in': 'Choose video',
  'image-in': 'Choose image',
  'subtitle-in': 'Choose subtitles',
  directory: 'Choose folder',
  save: 'Save as',
};

const HINTS: Record<PathFieldKind, string> = {
  'audio-in': 'Audio file to read',
  'video-in': 'Video file to read',
  'image-in': 'Cover image',
  'subtitle-in': 'Subtitle file',
  directory: 'Folder to process',
  save: 'File to write',
};

/**
 * A path field backed by the native Tauri dialog. The chosen path is shown as
 * read-only text; outside the desktop app it degrades to a plain text input
 * with a generic hint — never an example path.
 */
export function PathField({
  label,
  value,
  onChange,
  kind,
  saveExtension,
  hint,
}: PathFieldProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const [busy, setBusy] = useState(false);

  const choose = async () => {
    setBusy(true);
    try {
      const filters =
        kind === 'save'
          ? [{ name: 'File', extensions: [saveExtension ?? 'wav'] }]
          : [IN_FILTERS[kind]];
      const selected = await open({
        directory: kind === 'directory',
        multiple: false,
        filters,
        ...(kind === 'save' ? { save: true } : {}),
      });
      if (typeof selected === 'string') onChange(selected);
    } catch {
      // A cancelled dialog yields null; anything else keeps the current value.
    } finally {
      setBusy(false);
    }
  };

  const Icon =
    kind === 'directory'
      ? FolderOpen
      : kind === 'video-in'
        ? FileVideo
        : kind === 'image-in'
          ? FileImage
          : kind === 'subtitle-in'
            ? FileText
            : FileAudio;

  return (
    <div className="space-y-1.5">
      <span className="block text-[13px] font-medium leading-5 text-secondary">{label}</span>
      <div className="flex items-center gap-2">
        {isTauri ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={choose}
              disabled={busy}
              leftIcon={<Icon className="h-4 w-4" />}
            >
              {BUTTON_LABEL[kind]}
            </Button>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px] leading-4 text-muted">
              {value || 'No path chosen'}
            </span>
          </>
        ) : (
          <Input
            label={label}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={HINTS[kind]}
          />
        )}
      </div>
      {hint && <p className="text-[12px] leading-4 text-muted">{hint}</p>}
    </div>
  );
}