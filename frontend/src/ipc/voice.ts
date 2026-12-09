/**
 * Audio Labs Pro — IPC client: voice surface.
 * Split out of `client.ts` to stay under the file-length guard.
 */

import { invoke } from '@tauri-apps/api/core';
import type {
  ModelItem,
  VoiceProfile,
  ConsentRecord,
  CaptureTake,
  TranscriptWord,
  StoryScript,
  AcxChapterFileDto,
  AcxQaReport,
  M4bExportRequestDto,
  M4bExportReport,
  StemSeparationRequestDto,
  StemSeparationReport,
  RateFitRequestDto,
  RateFitReport,
  VideoRemuxRequestDto,
  RemuxReport,
  HardwareProfile,
  SystemStats,
  DesktopTtsReport,
  LexiconRule,
  LexiconPreview,
  SpectralRepairRequestDto,
  SpectralRepairReport,
  PitchShiftRequestDto,
  PitchShiftReport,
  TimeStretchRequestDto,
  TimeStretchReport,
} from './types';
import { mockVoiceProfiles } from './mock/state';
import { isTauriEnvironment } from './session';


export async function getModelCatalogue(): Promise<ModelItem[]> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    try {
      return await invoke<ModelItem[]>('get_model_catalogue');
    } catch {
      // Fallback
    }
  }

  return [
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
    },
  ];
}



export async function getVoiceProfiles(): Promise<VoiceProfile[]> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    try {
      return await invoke<VoiceProfile[]>('get_voice_profiles');
    } catch {
      // Fallback
    }
  }
  return [...mockVoiceProfiles];
}


export async function createVoiceProfile(
  profile: Partial<VoiceProfile>,
  consent: ConsentRecord
): Promise<VoiceProfile> {
  // Client-side pre-check only; the backend validates again and stamps the
  // consent time itself. There is no browser stand-in: cloning needs the
  // desktop app's real profile store.
  if (!consent.speaker_name.trim() || !consent.attested_by.trim() || consent.statement.length < 10) {
    throw new Error('Consent gate violation: valid human consent record is mandatory.');
  }
  if (!isTauriEnvironment()) {
    throw new Error('Voice cloning requires the desktop app.');
  }
  return await invoke<VoiceProfile>('create_voice_profile', {
    request: {
      name: profile.name?.trim() || consent.speaker_name.trim(),
      language: profile.language || 'English',
      tags: profile.tags || ['custom'],
      speed: profile.speed || 1.0,
      pitch: profile.pitch || 0.0,
      energy: profile.energy || 1.0,
      emotion: profile.emotion || 'neutral',
      consent,
    },
  });
}


export async function getCaptures(): Promise<CaptureTake[]> {
  return [];
}


export async function getTranscript(): Promise<TranscriptWord[]> {
  return [];
}


export async function getStories(): Promise<StoryScript[]> {
  return [];
}


export async function analyzeAcxChapters(
  chapters: AcxChapterFileDto[],
): Promise<AcxQaReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return invoke<AcxQaReport>('audiobook_acx_analyze', { chapters });
  }
  const results = chapters.map((chapter, index) => ({
    title: chapter.title,
    rms_dbfs: -20 + index * 0.2,
    true_peak_dbfs: -6.5,
    noise_floor_dbfs: -62,
    compliant: true,
    failures: [],
  }));
  return {
    chapters: results,
    compliant_count: results.length,
    total_count: results.length,
    all_compliant: results.length > 0,
  };
}


export async function exportAudiobookM4b(
  request: M4bExportRequestDto,
): Promise<M4bExportReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return invoke<M4bExportReport>('audiobook_export_m4b', { request });
  }
  const duration = request.chapters.reduce(
    (total, chapter) => total + chapter.duration_secs,
    0,
  );
  return {
    path: request.output_path,
    frames: Math.max(1, Math.round(duration * 48)),
    duration_secs: duration,
    bitrate: 64_000,
    chapter_count: request.chapters.length,
    has_cover: Boolean(request.cover_path),
  };
}


export async function separateStems(
  request: StemSeparationRequestDto,
): Promise<StemSeparationReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return invoke<StemSeparationReport>('dubbing_separate_stems', { request });
  }
  return {
    stems: ['vocals', 'drums', 'bass', 'other'].map((name) => ({
      name,
      path: `${request.output_dir}/${name}.wav`,
    })),
    sample_rate: 48_000,
  };
}


export async function fitRate(request: RateFitRequestDto): Promise<RateFitReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return invoke<RateFitReport>('dubbing_fit_rate', { request });
  }
  return {
    path: request.output_path,
    duration_secs: request.target_duration_secs,
    plan: {
      current_duration_secs: request.target_duration_secs,
      target_duration_secs: request.target_duration_secs,
      recommended_speed: 1,
      stretch_ratio: 1,
      uses_wsola: false,
      within_tts_range: true,
    },
  };
}


export async function remuxVideo(
  request: VideoRemuxRequestDto,
): Promise<RemuxReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return invoke<RemuxReport>('dubbing_remux', { request });
  }
  return {
    output_path: request.output_path,
    duration_secs: null,
    video_stream_copied: true,
    audio_codec: 'aac',
  };
}

// Mock timeline state for browser testing

export async function verifyModelIntegrity(modelId: string): Promise<ModelItem> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<ModelItem>('verify_model_integrity_cmd', { modelId });
  }
  const list = await getModelCatalogue();
  const found = list.find((m) => m.id === modelId) ?? list[0];
  return { ...found, status: 'verified' };
}


export async function getHardwareProfile(): Promise<HardwareProfile> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<HardwareProfile>('get_hardware_profile');
  }
  return {
    total_ram_gb: 16.0,
    available_ram_gb: 8.5,
    cpu_cores: 8,
    gpu_detected: false,
    gpu_description: null,
    recommended_tier: 'Fast (Lightweight)',
  };
}


export async function getSystemStats(): Promise<SystemStats> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<SystemStats>('get_system_stats');
  }
  return {
    cpu_load_percent: null,
    ram_used_percent: 0,
    ram_used_gb: 0,
    ram_total_gb: 0,
    cpu_cores: 0,
    cpu_temp_celsius: null,
    disk_free_gb: null,
    disk_total_gb: null,
    gpu_detected: false,
    gpu_description: null,
    inference_ready: false,
  };
}


export async function desktopTtsSynthesize(
  voiceId: string,
  text: string,
  speed = 1.0
): Promise<DesktopTtsReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<DesktopTtsReport>('desktop_tts_synthesize', {
      voiceId,
      text,
      speed,
    });
  }
  return {
    path: '/tmp/alp-desktop-ops/mock-tts.wav',
    duration_secs: Math.max(1.2, +(text.trim().split(/\s+/).length * 0.35).toFixed(1)),
    sample_rate: 24000,
    engine: 'builtin-acoustic',
    voice_id: voiceId,
  };
}


export async function applyPronunciationLexicon(
  rules: LexiconRule[],
  text: string
): Promise<LexiconPreview> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<LexiconPreview>('apply_pronunciation_lexicon', { rules, text });
  }
  let output = text;
  for (const r of rules) {
    if (r.word.trim() && r.replacement.trim()) {
      output = output.replaceAll(r.word.trim(), r.replacement.trim());
    }
  }
  return {
    output_text: output,
    tokens: [`TEXT: ${output}`],
  };
}


export async function dspSpectralRepairFile(
  request: SpectralRepairRequestDto
): Promise<SpectralRepairReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<SpectralRepairReport>('dsp_spectral_repair_file', { request });
  }
  return { path: request.output_path, mode: request.mode, frames: 48000, sample_rate: 48000 };
}


export async function dspPitchShiftFile(
  request: PitchShiftRequestDto
): Promise<PitchShiftReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<PitchShiftReport>('dsp_pitch_shift_file', { request });
  }
  return { path: request.output_path, semitones: request.semitones, duration_secs: 4.0 };
}

export async function dspTimeStretchFile(
  request: TimeStretchRequestDto
): Promise<TimeStretchReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimeStretchReport>('dsp_time_stretch_file', { request });
  }
  return { path: request.output_path, ratio: request.ratio, duration_secs: 4.0 * request.ratio };
}

