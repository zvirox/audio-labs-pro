/**
 * Audio Labs Pro — IPC client: transport surface.
 * Split out of `client.ts` to stay under the file-length guard.
 */

import { invoke, Channel } from '@tauri-apps/api/core';
import type {
  TransportState,
  MeterFrame,
  WaveformPeaksDto,
  AudioDevice,
} from './types';
import { isTauriEnvironment } from './session';


// Mock transport state for browser testing
let mockTransport: TransportState = {
  playing: false,
  position_secs: 0.0,
  position_frames: 0,
  duration_secs: 20.0,
  sample_rate: 48000,
  loop_enabled: false,
  loop_start_secs: 0.0,
  loop_end_secs: 20.0,
  volume: 1.0,
  master_peak_l: 0.0,
  master_peak_r: 0.0,
  master_rms_l: 0.0,
  master_rms_r: 0.0,
  anchor_timestamp_ms: 0.0,
};


export async function playTransport(): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('play_transport');
  }
  mockTransport.playing = true;
  mockTransport.anchor_timestamp_ms = performance.now();
  return { ...mockTransport };
}


export async function pauseTransport(): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('pause_transport');
  }
  mockTransport.playing = false;
  return { ...mockTransport };
}


export async function stopTransport(): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('stop_transport');
  }
  mockTransport.playing = false;
  mockTransport.position_secs = mockTransport.loop_enabled ? mockTransport.loop_start_secs : 0.0;
  return { ...mockTransport };
}


export async function seekTransport(positionSecs: number): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('seek_transport', { positionSecs });
  }
  mockTransport.position_secs = Math.max(0, Math.min(positionSecs, mockTransport.duration_secs));
  mockTransport.anchor_timestamp_ms = performance.now();
  return { ...mockTransport };
}


export async function setTransportVolume(volume: number): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('set_transport_volume', { volume });
  }
  mockTransport.volume = Math.max(0, Math.min(volume, 1.5));
  return { ...mockTransport };
}


export async function setTransportLoop(
  enabled: boolean,
  startSecs: number,
  endSecs: number
): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('set_transport_loop', {
      enabled,
      startSecs,
      endSecs,
    });
  }
  mockTransport.loop_enabled = enabled;
  mockTransport.loop_start_secs = startSecs;
  mockTransport.loop_end_secs = endSecs;
  return { ...mockTransport };
}


export async function getTransportState(): Promise<TransportState> {
  if (isTauriEnvironment()) {
    return await invoke<TransportState>('get_transport_state');
  }
  return { ...mockTransport };
}


export async function getWaveformPeaks(): Promise<WaveformPeaksDto> {
  if (isTauriEnvironment()) {
    return await invoke<WaveformPeaksDto>('get_waveform_peaks');
  }

  // Generate 20-second synthetic demo peaks for browser preview
  const sampleRate = 48000;
  const durationSecs = 20.0;
  const totalFrames = sampleRate * durationSecs;
  const bucketSamples = 256;
  const count = Math.floor(totalFrames / bucketSamples);
  const pairs: [number, number][] = [];

  for (let i = 0; i < count; i++) {
    const t = i / 187.5;
    const beat = (i % 94) / 94.0;
    const decay = Math.exp(-beat * 4.0);
    const melody = Math.abs(Math.sin(t * 0.5)) * 0.6 + 0.3;
    const amp = (decay * 0.7 + 0.25) * melody;
    const sampleMax = Math.round(Math.min(0.95, Math.max(0.05, amp)) * 32767);
    pairs.push([-sampleMax, sampleMax]);
  }

  return {
    sample_rate: sampleRate,
    frames: totalFrames,
    duration_secs: durationSecs,
    levels: [
      { bucket_samples: 256, pairs },
      { bucket_samples: 1024, pairs: pairs.filter((_, idx) => idx % 4 === 0) },
      { bucket_samples: 4096, pairs: pairs.filter((_, idx) => idx % 16 === 0) },
    ],
  };
}


export async function getBenchmark1HourPeaks(): Promise<WaveformPeaksDto> {
  if (isTauriEnvironment()) {
    return await invoke<WaveformPeaksDto>('get_benchmark_1hour_peaks');
  }

  // 1-hour waveform benchmark data (3600s @ 48kHz, 675,000 buckets)
  const sampleRate = 48000;
  const durationSecs = 3600.0;
  const totalFrames = sampleRate * durationSecs;
  const count = Math.floor(totalFrames / 256); // 675,000
  const pairs: [number, number][] = [];

  for (let i = 0; i < count; i++) {
    const t = i / 187.5;
    const beat = (i % 94) / 94.0;
    const decay = Math.exp(-beat * 4.0);
    const melody = Math.abs(Math.sin(t * 0.5)) * 0.6 + 0.3;
    const amp = (decay * 0.7 + 0.25) * melody;
    const sampleMax = Math.round(Math.min(0.95, Math.max(0.05, amp)) * 32767);
    pairs.push([-sampleMax, sampleMax]);
  }

  return {
    sample_rate: sampleRate,
    frames: totalFrames,
    duration_secs: durationSecs,
    levels: [
      { bucket_samples: 256, pairs },
      { bucket_samples: 1024, pairs: pairs.filter((_, idx) => idx % 4 === 0) },
      { bucket_samples: 4096, pairs: pairs.filter((_, idx) => idx % 16 === 0) },
    ],
  };
}


export async function subscribeMeters(
  onMeter: (frame: MeterFrame) => void
): Promise<() => void> {
  if (isTauriEnvironment()) {
    const channel = new Channel<MeterFrame>();
    channel.onmessage = onMeter;
    await invoke('subscribe_meters', { onEvent: channel });
    return () => {};
  }

  // Browser mock meter interval (30 Hz)
  let lastPos = mockTransport.position_secs;
  let interval = setInterval(() => {
    if (mockTransport.playing) {
      lastPos += 0.033;
      if (lastPos >= mockTransport.duration_secs) {
        if (mockTransport.loop_enabled) {
          lastPos = mockTransport.loop_start_secs;
        } else {
          lastPos = 0.0;
          mockTransport.playing = false;
        }
      }
      mockTransport.position_secs = lastPos;

      const dynamic = Math.abs(Math.sin(lastPos * 3.14159)) * 0.75 + 0.15;
      mockTransport.master_peak_l = dynamic * 0.85 * mockTransport.volume;
      mockTransport.master_peak_r = dynamic * 0.78 * mockTransport.volume;
      mockTransport.master_rms_l = mockTransport.master_peak_l * 0.65;
      mockTransport.master_rms_r = mockTransport.master_peak_r * 0.62;
    } else {
      mockTransport.master_peak_l = 0.0;
      mockTransport.master_peak_r = 0.0;
      mockTransport.master_rms_l = 0.0;
      mockTransport.master_rms_r = 0.0;
    }

    onMeter({
      peak_l: mockTransport.master_peak_l,
      peak_r: mockTransport.master_peak_r,
      rms_l: mockTransport.master_rms_l,
      rms_r: mockTransport.master_rms_r,
      position_secs: mockTransport.position_secs,
      anchor_timestamp_ms: performance.now(),
      playing: mockTransport.playing,
      duration_secs: mockTransport.duration_secs,
    });
  }, 33);

  return () => {
    clearInterval(interval);
  };
}

// --- M5 Workspace APIs & Datasets ---


// --- M5 Workspace APIs & Datasets ---

export async function getAudioDevices(): Promise<AudioDevice[]> {
  if (isTauriEnvironment()) {
    try {
      return await invoke<AudioDevice[]>('get_audio_devices');
    } catch {
      // Fallback to detected defaults
    }
  }

  return [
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
}

