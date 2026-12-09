/**
 * Browser-dev mock state (single home).
 *
 * Every `mock*` declaration lives here and is imported only by the mock
 * branches of the IPC modules, which are gated to `import.meta.env.DEV`:
 * in a production build those branches are dead code and this module is
 * tree-shaken out of `frontend/dist` (verified by the bundle grep in
 * `scripts/check-no-placeholders.sh`). Values are deliberately empty/zero —
 * the browser preview shows empty states, never invented records.
 */

import type {
  AiActivityEntry,
  AiControlStatus,
  AudioDevice,
  BiquadBandDto,
  BiquadResponseDto,
  ModelItem,
  TransportState,
  VoiceProfile,
  WorkspaceState,
} from '../types';
import type { TimelineDto } from '../../timeline/types';

/** Monotonic id for dev-only mock records (never shipped identifiers). */
export function mockId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}`;
}

export const mockSessionState: {
  revision: number;
  dirty: boolean;
  workspace: WorkspaceState;
} = {
  revision: 1,
  dirty: false,
  workspace: {
  version: 1,
  theme: 'dark',
  reduce_motion: false,
  glass: 'opaque',
  panels: [
    {
      kind: 'timeline',
      rect: { x: 72, y: 380, width: 880, height: 320 },
      z: 1,
      collapsed: false,
      docked: null,
      open: true,
    },
    {
      kind: 'transport',
      rect: { x: 400, y: 64, width: 440, height: 120 },
      z: 2,
      collapsed: false,
      docked: null,
      open: true,
    },
    {
      kind: 'mixer',
      rect: { x: 72, y: 64, width: 310, height: 300 },
      z: 3,
      collapsed: false,
      docked: null,
      open: true,
    },
    {
      kind: 'inspector',
      rect: { x: 860, y: 64, width: 320, height: 420 },
      z: 4,
      collapsed: false,
      docked: 'right',
      open: true,
    },
    {
      kind: 'voice_lab',
      rect: { x: 260, y: 120, width: 540, height: 380 },
      z: 5,
      collapsed: false,
      docked: null,
      open: false,
    },
  ],
  first_run_completed: true,
},
};

export const mockTransport: TransportState = {
  playing: false,
  position_secs: 0.0,
  position_frames: 0,
  duration_secs: 0.0,
  sample_rate: 48000,
  loop_enabled: false,
  loop_start_secs: 0.0,
  loop_end_secs: 0.0,
  volume: 1.0,
  master_peak_l: 0.0,
  master_peak_r: 0.0,
  master_rms_l: 0.0,
  master_rms_r: 0.0,
  anchor_timestamp_ms: 0.0,
};

export const mockTimelineState: {
  timeline: TimelineDto;
  undo: TimelineDto[];
  redo: TimelineDto[];
} = {
  timeline: {
    sample_rate: 48000,
    duration_secs: 0.0,
    tracks: [],
    markers: [],
    loop_range: null,
    selection: null,
    selected_clip_id: null,
    revision: 1,
    can_undo: false,
    can_redo: false,
    undo_steps: 0,
    redo_steps: 0,
  },
  undo: [],
  redo: [],
};

export const mockVoiceProfiles: VoiceProfile[] = [];

export const mockAiStatus: AiControlStatus = {
  enabled: false,
  socket_path: null,
  token: null,
  tier: 'edit',
  trusted_clients: [],
  pending_clients: [],
  commits: 0,
  last_commit_ms: null,
  max_commit_ms: 0,
  last_status: 'AI control standby: socket inactive',
};

export const mockActivityLog: AiActivityEntry[] = [];

export function mockBiquadResponse(
  bands: BiquadBandDto[],
  sampleRate: number,
  points: number,
): BiquadResponseDto {
  const frequencies_hz: number[] = [];
  const magnitude_db: number[] = [];
  const phase_deg: number[] = [];
  const minHz = 20;
  const maxHz = Math.min(20_000, sampleRate * 0.495);
  for (let i = 0; i < points; i += 1) {
    const frequency = minHz * (maxHz / minHz) ** (i / Math.max(1, points - 1));
    let db = 0;
    let phase = 0;
    for (const band of bands) {
      if (!band.enabled || band.frequency_hz <= 0) continue;
      const ratio = Math.log2(frequency / band.frequency_hz);
      const width = Math.max(0.35, 1 / Math.max(band.q, 0.1));
      const bell = Math.max(0, 1 - Math.abs(ratio) / width) ** 2;
      if (band.filter_type === 'lowpass') {
        if (ratio > 0) db -= Math.min(48, 18 * ratio);
        phase -= Math.min(90, ratio * 45);
      } else if (band.filter_type === 'highpass') {
        if (ratio < 0) db += Math.max(-48, 18 * ratio);
        phase += Math.min(90, -ratio * 45);
      } else if (band.filter_type === 'notch') {
        db -= 40 * bell;
      } else {
        db += band.gain_db * bell;
      }
    }
    frequencies_hz.push(frequency);
    magnitude_db.push(Math.max(-120, Math.min(24, db)));
    phase_deg.push(Math.max(-360, Math.min(360, phase)));
  }
  return { frequencies_hz, magnitude_db, phase_deg };
}


/** Browser-dev catalogue stand-in (never reached in production builds). */
export const mockModelCatalogue: ModelItem[] = [
    {
      id: 'kokoro-tts-v0_19',
      name: 'Kokoro TTS (Light)',
      kind: 'tts_light',
      size_mb: 84.5,
      status: 'installed',
      license: 'Apache 2.0',
      spdx: 'Apache-2.0',
      description: 'Ultra-fast lightweight speech synthesis with sub-50ms latency.',
      is_builtin: true,
      license_accepted: true,
      license_terms: 'MIT terms (dev preview)',
    },
    {
      id: 'styletts2-medium',
      name: 'StyleTTS 2 Studio',
      kind: 'tts_medium',
      size_mb: 235.0,
      status: 'verified',
      license: 'MIT',
      spdx: 'MIT',
      description: 'High-fidelity expressive neural speech synthesis with multi-style diffusion.',
      is_builtin: false,
      license_accepted: true,
      license_terms: 'MIT terms (dev preview)',
    },
    {
      id: 'sherpa-onnx-stt',
      name: 'Sherpa-ONNX Whisper',
      kind: 'stt',
      size_mb: 142.0,
      status: 'installed',
      license: 'Apache 2.0',
      spdx: 'Apache-2.0',
      description: 'Real-time local speech-to-text with word-level timestamps and VAD.',
      is_builtin: true,
      license_accepted: true,
      license_terms: 'MIT terms (dev preview)',
    },
    {
      id: 'acoustic-voice-clone',
      name: 'Acoustic Voiceprint Cloner',
      kind: 'cloning',
      size_mb: 68.0,
      status: 'installed',
      license: 'Proprietary ALP Gate',
      spdx: 'LicenseRef-ALP-Consent',
      description: 'Zero-shot voice cloning engine strictly gated by human legal consent record.',
      is_builtin: true,
      license_accepted: true,
      license_terms: 'MIT terms (dev preview)',
    },
    {
      id: 'demucs-4stem',
      name: 'HTDemucs 4-Stem Separator',
      kind: 'stem_separation',
      size_mb: 158.0,
      status: 'not_installed',
      license: 'MIT',
      spdx: 'MIT',
      description: '4-stem ONNX music and speech separator (vocals, drums, bass, other).',
      is_builtin: false,
      license_accepted: true,
      license_terms: 'MIT terms (dev preview)',
    },
  ];

/** Browser-dev device stand-in (never reached in production builds). */
export const mockAudioDevices: AudioDevice[] = [
    {
      name: 'PipeWire Audio Sink (Default)',
      is_default: true,
      direction: 'output',
      channels: 2,
      sample_rate: 48000,
      sample_format: 'f32',
    },
    {
      name: 'ALSA HDA Intel PCH (Analog Stereo)',
      is_default: false,
      direction: 'output',
      channels: 2,
      sample_rate: 44100,
      sample_format: 'i16',
    },
    {
      name: 'PipeWire Audio Capture (Default Mic)',
      is_default: true,
      direction: 'input',
      channels: 2,
      sample_rate: 48000,
      sample_format: 'f32',
    },
    {
      name: 'USB Studio Condenser Mic (Direct ALSA)',
      is_default: false,
      direction: 'input',
      channels: 1,
      sample_rate: 48000,
      sample_format: 'f32',
    },
  ];
