/**
 * Browser-dev spectrogram synthesis for `getClipSpectrogram`.
 *
 * Only reachable in `vite dev` without Tauri (see ipc/mock/state.ts);
 * never bundled into production.
 */

import type { SpectrogramData } from '../types';

export async function mockClipSpectrogram(numFreqBins?: number): Promise<SpectrogramData> {
// Synthesize realistic mock spectrogram for preview/browser mode
const numFrames = 120;
const numBins = numFreqBins || 128;
const durationSec = 8.5;
const sampleRate = 48000;
const freqBinsHz: number[] = [];
const timeStampsSec: number[] = [];
const matrix: number[] = new Array(numFrames * numBins);

for (let b = 0; b < numBins; b++) {
  const fraction = b / (numBins - 1);
  const f = 20.0 * Math.pow(20000.0 / 20.0, fraction);
  freqBinsHz.push(Math.round(f * 10) / 10);
}

for (let f = 0; f < numFrames; f++) {
  const t = (f / (numFrames - 1)) * durationSec;
  timeStampsSec.push(Math.round(t * 1000) / 1000);
  for (let b = 0; b < numBins; b++) {
    const freq = freqBinsHz[b];
    // Energy pattern: fundamentals around 220Hz, harmonics at 440, 880, 1760Hz
    const fund = Math.exp(-Math.pow((freq - 220) / 40, 2));
    const h1 = 0.8 * Math.exp(-Math.pow((freq - 440) / 60, 2));
    const h2 = 0.6 * Math.exp(-Math.pow((freq - 880) / 90, 2));
    const h3 = 0.4 * Math.exp(-Math.pow((freq - 1760) / 150, 2));
    const noise = 0.05 * Math.abs(Math.sin(f * 12.9898 + b * 78.233));
    const intensity = Math.min(1.0, Math.max(0.0, (fund + h1 + h2 + h3 + noise) * (0.6 + 0.4 * Math.sin(t * 2))));
    matrix[f * numBins + b] = intensity;
  }
}

return {
  sample_rate: sampleRate,
  duration_sec: durationSec,
  num_frames: numFrames,
  num_bins: numBins,
  freq_bins_hz: freqBinsHz,
  time_stamps_sec: timeStampsSec,
  matrix,
  min_db: -100.0,
  max_db: 0.0,
};
}
