/**
 * Audio Labs Pro — IPC client: effects surface.
 * Split out of `client.ts` to stay under the file-length guard.
 */

import { invoke } from '@tauri-apps/api/core';
import type {
  EffectStage,
  BiquadBandDto,
  BiquadResponseDto,
  MacroRequestDto,
  MacroJobReportDto,
  DiscoveredPlugin,
} from './types';
import { isTauriEnvironment } from './session';


export async function getEffectsChain(): Promise<EffectStage[]> {
  return [
    {
      id: 'hum_removal',
      name: '50/60Hz Hum Filter',
      category: 'Denoise',
      enabled: true,
      params: { freq: 60, q: 8.0, reduction: -24 },
    },
    {
      id: 'click_removal',
      name: 'De-Clicker & De-Plosive',
      category: 'Restoration',
      enabled: true,
      params: { threshold: -18, sensitivity: 0.75 },
    },
    {
      id: 'parametric_eq',
      name: '4-Band Parametric EQ',
      category: 'Tone',
      enabled: true,
      params: { lowGain: -1.5, midGain: 2.0, highGain: 1.0, highFreq: 8500 },
    },
    {
      id: 'de_esser',
      name: 'Dynamic De-Esser',
      category: 'Vocal',
      enabled: true,
      params: { threshold: -22, frequency: 6500, ratio: 4.0 },
    },
    {
      id: 'compressor',
      name: 'Multiband Compressor',
      category: 'Dynamics',
      enabled: true,
      params: { threshold: -16, ratio: 3.5, attack: 15, release: 120 },
    },
    {
      id: 'peak_limiter',
      name: 'Broadcast Peak Limiter',
      category: 'Mastering',
      enabled: true,
      params: { ceiling: -1.0, release: 50 },
    },
  ];
}


function mockBiquadResponse(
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

/** Real biquad magnitude/phase response from the desktop mix engine. */

/** Real biquad magnitude/phase response from the desktop mix engine. */
export async function getEffectsResponse(
  bands: BiquadBandDto[],
  sampleRate = 48_000,
  points = 160,
): Promise<BiquadResponseDto> {
  if (isTauriEnvironment()) {
    return invoke<BiquadResponseDto>('effects_get_response', {
      bands,
      sampleRate,
      points,
    });
  }
  return mockBiquadResponse(bands, sampleRate, points);
}

/** Run a DSP macro over a directory of audio files. */

/** Run a DSP macro over a directory of audio files. */
export async function runDspMacro(
  request: MacroRequestDto,
): Promise<MacroJobReportDto> {
  if (isTauriEnvironment()) {
    return invoke<MacroJobReportDto>('dsp_macro_batch', { request });
  }
  return {
    job_id: 'mock-macro-job',
    report: {
      processed: 1,
      succeeded: 1,
      failed: 0,
      files: [
        {
          input: `${request.input_dir}/take.wav`,
          output: `${request.output_dir}/take.wav`,
          ok: true,
          error: null,
        },
      ],
      cancelled: false,
    },
  };
}


export async function getDiscoveredPlugins(): Promise<DiscoveredPlugin[]> {
  if (isTauriEnvironment()) {
    return await invoke<DiscoveredPlugin[]>('get_discovered_plugins');
  }
  return [
    {
      id: 'u-he-satin',
      name: 'Satin Tape Machine',
      vendor: 'u-he',
      format: 'CLAP',
      category: 'Saturation',
    },
    {
      id: 'valhalla-vintage-verb',
      name: 'VintageVerb Studio',
      vendor: 'Valhalla DSP',
      format: 'CLAP',
      category: 'Reverb',
    },
    {
      id: 'lsp-compressor-stereo',
      name: 'LSP Multiband Compressor',
      vendor: 'Linux Studio Plugins',
      format: 'LV2',
      category: 'Dynamics',
    },
    {
      id: 'calf-parametric-eq',
      name: 'Calf 8-Band Parametric EQ',
      vendor: 'Calf Studio Gear',
      format: 'LV2',
      category: 'Equalizer',
    },
    {
      id: 'vst3:Discovered-VST3',
      name: 'Discovered VST3 Bundle',
      vendor: 'VST3',
      format: 'VST3',
      category: 'Effect',
    },
  ];
}

