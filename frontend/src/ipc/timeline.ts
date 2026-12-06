/**
 * Audio Labs Pro — IPC client: timeline surface.
 * Split out of `client.ts` to stay under the file-length guard.
 */

import { invoke } from '@tauri-apps/api/core';
import type {
  TimelineDto,
  TimelineClipDto,
  TrackViewMode,
  SpectralSelectionDto,
  TimelinePanPointDto,
  TimelineEnvelopePointDto,
  SpectrogramData,
} from './types';
import { isTauriEnvironment } from './session';


// Mock timeline state for browser testing
let mockTimeline: TimelineDto = {
  sample_rate: 48000,
  duration_secs: 24.0,
  tracks: [
    {
      id: 'track-01',
      name: 'Vocal Lead (Acoustic)',
      gain: 1.0,
      pan: 0.0,
      muted: false,
      solo: false,
      armed: true,
      view_mode: 'waveform',
      spectral_selection: null,
      clips: [
        {
          id: 'clip-01',
          source_id: 'src-01',
          name: 'lead-take-01.wav',
          timeline_start_secs: 1.5,
          duration_secs: 8.5,
          source_start_secs: 0.0,
          gain: 1.0,
          fade_in_secs: 0.25,
          fade_out_secs: 0.5,
          envelope: [
            { offset_secs: 0.0, gain: 1.0 },
            { offset_secs: 4.2, gain: 0.8 },
            { offset_secs: 8.5, gain: 1.0 },
          ],
          pan_envelope: [
            { offset_secs: 0.0, pan: 0.0 },
            { offset_secs: 4.2, pan: 0.3 },
            { offset_secs: 8.5, pan: -0.2 },
          ],
          slip_offset_secs: 0.0,
        },
        {
          id: 'clip-02',
          source_id: 'src-02',
          name: 'lead-take-02.wav',
          timeline_start_secs: 11.0,
          duration_secs: 9.0,
          source_start_secs: 0.0,
          gain: 1.0,
          fade_in_secs: 0.1,
          fade_out_secs: 0.3,
          envelope: [],
          pan_envelope: [],
          slip_offset_secs: 0.0,
        },
      ],
    },
    {
      id: 'track-02',
      name: 'Background Harmonies',
      gain: 0.8,
      pan: -0.2,
      muted: false,
      solo: false,
      armed: false,
      view_mode: 'split',
      spectral_selection: {
        track_id: 'track-02',
        start_secs: 3.5,
        end_secs: 7.0,
        f_min_hz: 400.0,
        f_max_hz: 2400.0,
        center_freq_hz: 979.8,
        bandwidth_hz: 2000.0,
        q_factor: 0.49,
      },
      clips: [
        {
          id: 'clip-03',
          source_id: 'src-03',
          name: 'harmony-stack.wav',
          timeline_start_secs: 3.0,
          duration_secs: 7.0,
          source_start_secs: 0.0,
          gain: 0.75,
          fade_in_secs: 0.5,
          fade_out_secs: 0.5,
          envelope: [],
          pan_envelope: [],
          slip_offset_secs: 0.0,
        },
      ],
    },
    {
      id: 'track-03',
      name: 'Sub-bass & Floor Ambient',
      gain: 0.9,
      pan: 0.0,
      muted: false,
      solo: false,
      armed: false,
      view_mode: 'spectrogram',
      spectral_selection: null,
      clips: [],
    },
  ],
  markers: [
    { id: 'marker-01', time_secs: 1.5, label: 'Intro' },
    { id: 'marker-02', time_secs: 11.0, label: 'Verse 1' },
  ],
  loop_range: {
    start_secs: 1.5,
    end_secs: 10.0,
  },
  selection: null,
  selected_clip_id: 'clip-01',
  can_undo: true,
  can_redo: false,
  undo_steps: 4,
  redo_steps: 0,
  revision: 1,
};


let undoStack: TimelineDto[] = [];
let redoStack: TimelineDto[] = [];


function pushTimelineState(next: TimelineDto) {
  undoStack.push(JSON.parse(JSON.stringify(mockTimeline)));
  redoStack = [];
  mockTimeline = next;
  mockTimeline.revision += 1;
  mockTimeline.can_undo = undoStack.length > 0;
  mockTimeline.can_redo = redoStack.length > 0;
  mockTimeline.undo_steps = undoStack.length;
  mockTimeline.redo_steps = redoStack.length;
  window.dispatchEvent(
    new CustomEvent('session_revision_changed', {
      detail: { revision: mockTimeline.revision, is_dirty: true, reason: 'timeline_edit' },
    })
  );
}


export async function getTimelineState(): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('get_timeline_state');
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineUndo(): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_undo');
  }
  if (undoStack.length > 0) {
    redoStack.push(JSON.parse(JSON.stringify(mockTimeline)));
    mockTimeline = undoStack.pop()!;
    mockTimeline.can_undo = undoStack.length > 0;
    mockTimeline.can_redo = redoStack.length > 0;
    mockTimeline.undo_steps = undoStack.length;
    mockTimeline.redo_steps = redoStack.length;
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineRedo(): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_redo');
  }
  if (redoStack.length > 0) {
    undoStack.push(JSON.parse(JSON.stringify(mockTimeline)));
    mockTimeline = redoStack.pop()!;
    mockTimeline.can_undo = undoStack.length > 0;
    mockTimeline.can_redo = redoStack.length > 0;
    mockTimeline.undo_steps = undoStack.length;
    mockTimeline.redo_steps = redoStack.length;
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSplitClip(clipId: string, splitSecs: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_split_clip', { clipId, splitSecs });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  for (const track of next.tracks) {
    const idx = track.clips.findIndex((c) => c.id === clipId);
    if (idx !== -1) {
      const clip = track.clips[idx];
      const offset = splitSecs - clip.timeline_start_secs;
      if (offset > 0.05 && offset < clip.duration_secs - 0.05) {
        const leftDuration = offset;
        const rightDuration = clip.duration_secs - offset;
        const rightClip: TimelineClipDto = {
          ...clip,
          id: `clip-split-${Date.now().toString(36)}`,
          timeline_start_secs: splitSecs,
          duration_secs: rightDuration,
          source_start_secs: clip.source_start_secs + offset,
          fade_in_secs: 0.05,
        };
        clip.duration_secs = leftDuration;
        clip.fade_out_secs = 0.05;
        track.clips.splice(idx + 1, 0, rightClip);
        next.selected_clip_id = rightClip.id;
        pushTimelineState(next);
        break;
      }
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineDeleteSelected(ripple = false): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_delete_selected', { ripple });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  if (next.selected_clip_id) {
    for (const track of next.tracks) {
      const idx = track.clips.findIndex((c) => c.id === next.selected_clip_id);
      if (idx !== -1) {
        track.clips.splice(idx, 1);
        next.selected_clip_id = null;
        pushTimelineState(next);
        break;
      }
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineCut(ripple = false): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_cut', { ripple });
  }
  return timelineDeleteSelected(ripple);
}


export async function timelineCopy(): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke('timeline_copy');
  }
}


export async function timelinePaste(): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_paste');
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineMoveClip(
  clipId: string,
  targetTrackId: string,
  newStartSecs: number
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_move_clip', {
      clipId,
      targetTrackId,
      newStartSecs,
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  let foundClip: TimelineClipDto | null = null;
  for (const track of next.tracks) {
    const idx = track.clips.findIndex((c) => c.id === clipId);
    if (idx !== -1) {
      foundClip = track.clips.splice(idx, 1)[0];
      break;
    }
  }
  if (foundClip) {
    foundClip.timeline_start_secs = Math.max(0, newStartSecs);
    const targetTrack = next.tracks.find((t) => t.id === targetTrackId) || next.tracks[0];
    targetTrack.clips.push(foundClip);
    targetTrack.clips.sort((a, b) => a.timeline_start_secs - b.timeline_start_secs);
    next.selected_clip_id = foundClip.id;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineTrimClip(
  clipId: string,
  newStartSecs: number,
  newDurationSecs: number
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_trim_clip', {
      clipId,
      newStartSecs,
      newDurationSecs,
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  for (const track of next.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.timeline_start_secs = Math.max(0, newStartSecs);
      clip.duration_secs = Math.max(0.05, newDurationSecs);
      pushTimelineState(next);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetClipFades(
  clipId: string,
  fadeInSecs: number,
  fadeOutSecs: number
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_clip_fades', {
      clipId,
      fadeInSecs,
      fadeOutSecs,
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  for (const track of next.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.fade_in_secs = Math.max(0, fadeInSecs);
      clip.fade_out_secs = Math.max(0, fadeOutSecs);
      pushTimelineState(next);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetLoopRange(
  startSecs: number,
  endSecs: number,
  enabled: boolean
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_loop_range', {
      startSecs,
      endSecs,
      enabled,
    });
  }
  mockTimeline.loop_range = enabled ? { start_secs: startSecs, end_secs: endSecs } : null;
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineAddMarker(timeSecs: number, label: string): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_add_marker', { timeSecs, label });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  next.markers.push({
    id: `m-${Date.now().toString(36)}`,
    time_secs: timeSecs,
    label,
  });
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineRemoveMarker(markerId: string): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_remove_marker', { markerId });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  next.markers = next.markers.filter((m) => m.id !== markerId);
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSelectClip(clipId: string | null): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_select_clip', { clipId });
  }
  mockTimeline.selected_clip_id = clipId;
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetSelection(startSecs: number, endSecs: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_selection', { startSecs, endSecs });
  }
  mockTimeline.selection = {
    track_id: mockTimeline.tracks[0]?.id || null,
    start_secs: startSecs,
    end_secs: endSecs,
  };
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function getClipSpectrogram(
  clipId: string,
  fftSize?: number,
  windowType?: string,
  freqScale?: string,
  numFreqBins?: number
): Promise<SpectrogramData> {
  if (isTauriEnvironment()) {
    return await invoke<SpectrogramData>('get_clip_spectrogram', {
      clipId,
      fftSize,
      windowType,
      freqScale,
      numFreqBins,
    });
  }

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
      const noise = 0.05 * Math.random();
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


export async function timelineSetTrackViewMode(
  trackId: string,
  viewMode: TrackViewMode
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_track_view_mode', { trackId, viewMode });
  }
  const track = mockTimeline.tracks.find((t) => t.id === trackId);
  if (track) {
    track.view_mode = viewMode;
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetSpectralSelection(
  trackId: string,
  selection: SpectralSelectionDto | null
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_spectral_selection', { trackId, selection });
  }
  const track = mockTimeline.tracks.find((t) => t.id === trackId);
  if (track) {
    track.spectral_selection = selection;
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetClipPanEnvelope(
  clipId: string,
  points: TimelinePanPointDto[]
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_clip_pan_envelope', { clipId, points });
  }
  for (const track of mockTimeline.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.pan_envelope = points;
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSlipClip(
  clipId: string,
  deltaSecs: number
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_slip_clip', { clipId, deltaSecs });
  }
  for (const track of mockTimeline.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.slip_offset_secs = Math.max(0, (clip.slip_offset_secs || 0) + deltaSecs);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetClipEnvelope(
  clipId: string,
  points: TimelineEnvelopePointDto[]
): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_clip_envelope', {
      clipId,
      points: points.map((p) => [p.offset_secs, p.gain]),
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  for (const track of next.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.envelope = points;
      pushTimelineState(next);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineAddTrack(name: string): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_add_track', { name });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  next.tracks.push({
    id: `track-${Date.now().toString(36)}`,
    name: name.trim() || `Track ${next.tracks.length + 1}`,
    gain: 1.0,
    pan: 0.0,
    muted: false,
    solo: false,
    armed: false,
    view_mode: 'waveform',
    spectral_selection: null,
    clips: [],
  });
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetTrackGain(trackIndex: number, gain: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_track_gain', { trackIndex, gain });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].gain = Math.max(0, Math.min(2, gain));
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetTrackPan(trackIndex: number, pan: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_track_pan', { trackIndex, pan });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].pan = Math.max(-1, Math.min(1, pan));
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineToggleTrackMute(trackIndex: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_toggle_track_mute', { trackIndex });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].muted = !next.tracks[trackIndex].muted;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineToggleTrackSolo(trackIndex: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_toggle_track_solo', { trackIndex });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].solo = !next.tracks[trackIndex].solo;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineToggleTrackArm(trackIndex: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_toggle_track_arm', { trackIndex });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].armed = !next.tracks[trackIndex].armed;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimeline));
}


export async function timelineSetMasterGain(gain: number): Promise<TimelineDto> {
  if (isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_master_gain', { gain });
  }
  const next = JSON.parse(JSON.stringify(mockTimeline)) as TimelineDto;
  next.master_gain = Math.max(0, Math.min(4, gain));
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimeline));
}

