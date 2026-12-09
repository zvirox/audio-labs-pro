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
import { mockBiquadResponse } from './mock/state';
import { isTauriEnvironment } from './session';


export async function getEffectsChain(): Promise<EffectStage[]> {
  return [];
}



/** Real biquad magnitude/phase response from the desktop mix engine. */

/** Real biquad magnitude/phase response from the desktop mix engine. */
export async function getEffectsResponse(
  bands: BiquadBandDto[],
  sampleRate = 48_000,
  points = 160,
): Promise<BiquadResponseDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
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
  if (!import.meta.env.DEV || isTauriEnvironment()) {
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
  if (!import.meta.env.DEV || isTauriEnvironment()) {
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

