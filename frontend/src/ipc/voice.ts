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
import { isTauriEnvironment } from './session';


export async function getModelCatalogue(): Promise<ModelItem[]> {
  if (isTauriEnvironment()) {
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


let mockVoiceProfiles: VoiceProfile[] = [
  {
    id: 'voice-linus',
    name: 'Marcus Reed',
    language: 'English',
    tags: ['tech', 'energetic', 'clear'],
    kind: 'cloned',
    speed: 1.05,
    pitch: 0.0,
    energy: 1.1,
    emotion: 'warm',
    consent: {
      speaker_name: 'Marcus Reed',
      attested_by: 'User (Producer)',
      timestamp: Date.now() - 86400000,
      statement: 'I certify that the speaker provided explicit consent to generate this clone.',
    },
  },
  {
    id: 'voice-narrator',
    name: 'Studio Narrator (Acoustic)',
    language: 'English',
    tags: ['audiobook', 'deep', 'calm'],
    kind: 'prebuilt',
    speed: 0.95,
    pitch: -1.5,
    energy: 0.95,
    emotion: 'neutral',
  },
  {
    id: 'voice-broadcast',
    name: 'Radio Broadcaster',
    language: 'English',
    tags: ['broadcast', 'punchy', 'commercial'],
    kind: 'acoustic',
    speed: 1.1,
    pitch: 0.5,
    energy: 1.25,
    emotion: 'excited',
  },
];


export async function getVoiceProfiles(): Promise<VoiceProfile[]> {
  if (isTauriEnvironment()) {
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
  // Validate consent gate strictly
  if (!consent.speaker_name.trim() || !consent.attested_by.trim() || consent.statement.length < 10) {
    throw new Error('Consent gate violation: valid human consent record is mandatory.');
  }

  const newProfile: VoiceProfile = {
    id: `voice-${Date.now()}`,
    name: profile.name || 'New Voice',
    language: profile.language || 'English',
    tags: profile.tags || ['custom'],
    kind: 'cloned',
    speed: profile.speed || 1.0,
    pitch: profile.pitch || 0.0,
    energy: profile.energy || 1.0,
    emotion: profile.emotion || 'neutral',
    consent,
  };

  mockVoiceProfiles.unshift(newProfile);
  return newProfile;
}


export async function getCaptures(): Promise<CaptureTake[]> {
  return [
    {
      id: 'take-01',
      name: 'Lead Vocal — Verse 1 (Take 1)',
      duration_secs: 18.4,
      timestamp: 'Today at 11:42 AM',
      peak_db: -2.4,
      rms_db: -16.8,
      clipped: false,
    },
    {
      id: 'take-02',
      name: 'Lead Vocal — Verse 1 (Take 2)',
      duration_secs: 19.1,
      timestamp: 'Today at 11:46 AM',
      peak_db: -0.8,
      rms_db: -15.2,
      clipped: false,
    },
    {
      id: 'take-03',
      name: 'ADR Dub Dialogue — Cue 04',
      duration_secs: 7.8,
      timestamp: 'Today at 12:15 PM',
      peak_db: -3.1,
      rms_db: -18.2,
      clipped: false,
    },
  ];
}


export async function getTranscript(): Promise<TranscriptWord[]> {
  return [
    { word: 'Welcome', start_secs: 0.2, end_secs: 0.7, confidence: 0.99, speaker: 'Marcus' },
    { word: 'to', start_secs: 0.75, end_secs: 0.9, confidence: 0.98, speaker: 'Marcus' },
    { word: 'Audio', start_secs: 0.95, end_secs: 1.4, confidence: 0.99, speaker: 'Marcus' },
    { word: 'Labs', start_secs: 1.45, end_secs: 1.85, confidence: 0.99, speaker: 'Marcus' },
    { word: 'Pro,', start_secs: 1.9, end_secs: 2.3, confidence: 0.97, speaker: 'Marcus' },
    { word: 'the', start_secs: 2.6, end_secs: 2.8, confidence: 0.96, speaker: 'Marcus' },
    { word: 'open-source', start_secs: 2.85, end_secs: 3.6, confidence: 0.98, speaker: 'Marcus' },
    { word: 'studio', start_secs: 3.65, end_secs: 4.1, confidence: 0.99, speaker: 'Marcus' },
    { word: 'workstation', start_secs: 4.15, end_secs: 4.9, confidence: 0.98, speaker: 'Marcus' },
    { word: 'engineered', start_secs: 5.1, end_secs: 5.8, confidence: 0.99, speaker: 'Marcus' },
    { word: 'for', start_secs: 5.85, end_secs: 6.0, confidence: 0.99, speaker: 'Marcus' },
    { word: 'Linux.', start_secs: 6.05, end_secs: 6.6, confidence: 0.99, speaker: 'Marcus' },
  ];
}


export async function getStories(): Promise<StoryScript[]> {
  return [
    {
      id: 'story-01',
      title: 'The AI Audio Revolution',
      chapter: 1,
      lines: [
        {
          id: 'l-01',
          speaker: 'Studio Narrator (Acoustic)',
          text: 'In the heart of the digital workstation, silence gave way to sound.',
          status: 'ready',
          take_duration: 4.8,
        },
        {
          id: 'l-02',
          speaker: 'Marcus Reed',
          text: 'We are finally building studio audio tools that do not rely on cloud servers or closed silos.',
          status: 'ready',
          take_duration: 6.2,
        },
        {
          id: 'l-03',
          speaker: 'Radio Broadcaster',
          text: 'And the audio latency? Zero buffer underruns at forty-eight kilohertz!',
          status: 'pending',
        },
      ],
    },
  ];
}


export async function analyzeAcxChapters(
  chapters: AcxChapterFileDto[],
): Promise<AcxQaReport> {
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
    return await invoke<ModelItem>('verify_model_integrity_cmd', { modelId });
  }
  const list = await getModelCatalogue();
  const found = list.find((m) => m.id === modelId) ?? list[0];
  return { ...found, status: 'verified' };
}


export async function getHardwareProfile(): Promise<HardwareProfile> {
  if (isTauriEnvironment()) {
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


export async function desktopTtsSynthesize(
  voiceId: string,
  text: string,
  speed = 1.0
): Promise<DesktopTtsReport> {
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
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
  if (isTauriEnvironment()) {
    return await invoke<SpectralRepairReport>('dsp_spectral_repair_file', { request });
  }
  return { path: request.output_path, mode: request.mode, frames: 48000, sample_rate: 48000 };
}


export async function dspPitchShiftFile(
  request: PitchShiftRequestDto
): Promise<PitchShiftReport> {
  if (isTauriEnvironment()) {
    return await invoke<PitchShiftReport>('dsp_pitch_shift_file', { request });
  }
  return { path: request.output_path, semitones: request.semitones, duration_secs: 4.0 };
}

export async function dspTimeStretchFile(
  request: TimeStretchRequestDto
): Promise<TimeStretchReport> {
  if (isTauriEnvironment()) {
    return await invoke<TimeStretchReport>('dsp_time_stretch_file', { request });
  }
  return { path: request.output_path, ratio: request.ratio, duration_secs: 4.0 * request.ratio };
}

