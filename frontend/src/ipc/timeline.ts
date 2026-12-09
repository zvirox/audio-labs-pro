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
  ExportTimelineReport,
} from './types';
import { mockId, mockTimelineState } from './mock/state';
import { mockClipSpectrogram } from './mock/spectrogram';
import { isTauriEnvironment } from './session';






function pushTimelineState(next: TimelineDto) {
  mockTimelineState.undo.push(JSON.parse(JSON.stringify(mockTimelineState.timeline)));
  mockTimelineState.redo = [];
  mockTimelineState.timeline = next;
  mockTimelineState.timeline.revision += 1;
  mockTimelineState.timeline.can_undo = mockTimelineState.undo.length > 0;
  mockTimelineState.timeline.can_redo = mockTimelineState.redo.length > 0;
  mockTimelineState.timeline.undo_steps = mockTimelineState.undo.length;
  mockTimelineState.timeline.redo_steps = mockTimelineState.redo.length;
  window.dispatchEvent(
    new CustomEvent('session_revision_changed', {
      detail: { revision: mockTimelineState.timeline.revision, is_dirty: true, reason: 'timeline_edit' },
    })
  );
}


export async function getTimelineState(): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('get_timeline_state');
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineUndo(): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_undo');
  }
  if (mockTimelineState.undo.length > 0) {
    mockTimelineState.redo.push(JSON.parse(JSON.stringify(mockTimelineState.timeline)));
    mockTimelineState.timeline = mockTimelineState.undo.pop()!;
    mockTimelineState.timeline.can_undo = mockTimelineState.undo.length > 0;
    mockTimelineState.timeline.can_redo = mockTimelineState.redo.length > 0;
    mockTimelineState.timeline.undo_steps = mockTimelineState.undo.length;
    mockTimelineState.timeline.redo_steps = mockTimelineState.redo.length;
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineRedo(): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_redo');
  }
  if (mockTimelineState.redo.length > 0) {
    mockTimelineState.undo.push(JSON.parse(JSON.stringify(mockTimelineState.timeline)));
    mockTimelineState.timeline = mockTimelineState.redo.pop()!;
    mockTimelineState.timeline.can_undo = mockTimelineState.undo.length > 0;
    mockTimelineState.timeline.can_redo = mockTimelineState.redo.length > 0;
    mockTimelineState.timeline.undo_steps = mockTimelineState.undo.length;
    mockTimelineState.timeline.redo_steps = mockTimelineState.redo.length;
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSplitClip(clipId: string, splitSecs: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_split_clip', { clipId, splitSecs });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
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
          id: mockId('clip-split-'),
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
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineDeleteSelected(ripple = false): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_delete_selected', { ripple });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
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
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineCut(ripple = false): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_cut', { ripple });
  }
  return timelineDeleteSelected(ripple);
}


export async function timelineCopy(): Promise<void> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    await invoke('timeline_copy');
  }
}


export async function timelinePaste(): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_paste');
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineMoveClip(
  clipId: string,
  targetTrackId: string,
  newStartSecs: number
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_move_clip', {
      clipId,
      targetTrackId,
      newStartSecs,
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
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
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineTrimClip(
  clipId: string,
  newStartSecs: number,
  newDurationSecs: number
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_trim_clip', {
      clipId,
      newStartSecs,
      newDurationSecs,
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  for (const track of next.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.timeline_start_secs = Math.max(0, newStartSecs);
      clip.duration_secs = Math.max(0.05, newDurationSecs);
      pushTimelineState(next);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetClipFades(
  clipId: string,
  fadeInSecs: number,
  fadeOutSecs: number
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_clip_fades', {
      clipId,
      fadeInSecs,
      fadeOutSecs,
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  for (const track of next.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.fade_in_secs = Math.max(0, fadeInSecs);
      clip.fade_out_secs = Math.max(0, fadeOutSecs);
      pushTimelineState(next);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetLoopRange(
  startSecs: number,
  endSecs: number,
  enabled: boolean
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_loop_range', {
      startSecs,
      endSecs,
      enabled,
    });
  }
  mockTimelineState.timeline.loop_range = enabled ? { start_secs: startSecs, end_secs: endSecs } : null;
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineAddMarker(timeSecs: number, label: string): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_add_marker', { timeSecs, label });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  next.markers.push({
    id: mockId('m-'),
    time_secs: timeSecs,
    label,
  });
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineRemoveMarker(markerId: string): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_remove_marker', { markerId });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  next.markers = next.markers.filter((m) => m.id !== markerId);
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSelectClip(clipId: string | null): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_select_clip', { clipId });
  }
  mockTimelineState.timeline.selected_clip_id = clipId;
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetSelection(startSecs: number, endSecs: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_selection', { startSecs, endSecs });
  }
  mockTimelineState.timeline.selection = {
    track_id: mockTimelineState.timeline.tracks[0]?.id || null,
    start_secs: startSecs,
    end_secs: endSecs,
  };
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function getClipSpectrogram(
  clipId: string,
  fftSize?: number,
  windowType?: string,
  freqScale?: string,
  numFreqBins?: number
): Promise<SpectrogramData> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<SpectrogramData>('get_clip_spectrogram', {
      clipId,
      fftSize,
      windowType,
      freqScale,
      numFreqBins,
    });
  }

  return mockClipSpectrogram(numFreqBins);
}


export async function timelineSetTrackViewMode(
  trackId: string,
  viewMode: TrackViewMode
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_track_view_mode', { trackId, viewMode });
  }
  const track = mockTimelineState.timeline.tracks.find((t) => t.id === trackId);
  if (track) {
    track.view_mode = viewMode;
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetSpectralSelection(
  trackId: string,
  selection: SpectralSelectionDto | null
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_spectral_selection', { trackId, selection });
  }
  const track = mockTimelineState.timeline.tracks.find((t) => t.id === trackId);
  if (track) {
    track.spectral_selection = selection;
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetClipPanEnvelope(
  clipId: string,
  points: TimelinePanPointDto[]
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_clip_pan_envelope', { clipId, points });
  }
  for (const track of mockTimelineState.timeline.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.pan_envelope = points;
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSlipClip(
  clipId: string,
  deltaSecs: number
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_slip_clip', { clipId, deltaSecs });
  }
  for (const track of mockTimelineState.timeline.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.slip_offset_secs = Math.max(0, (clip.slip_offset_secs || 0) + deltaSecs);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetClipEnvelope(
  clipId: string,
  points: TimelineEnvelopePointDto[]
): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_clip_envelope', {
      clipId,
      points: points.map((p) => [p.offset_secs, p.gain]),
    });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  for (const track of next.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) {
      clip.envelope = points;
      pushTimelineState(next);
      break;
    }
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineAddTrack(name: string): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_add_track', { name });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  next.tracks.push({
    id: mockId('track-'),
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
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetTrackGain(trackIndex: number, gain: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_track_gain', { trackIndex, gain });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].gain = Math.max(0, Math.min(2, gain));
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetTrackPan(trackIndex: number, pan: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_track_pan', { trackIndex, pan });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].pan = Math.max(-1, Math.min(1, pan));
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineToggleTrackMute(trackIndex: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_toggle_track_mute', { trackIndex });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].muted = !next.tracks[trackIndex].muted;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineToggleTrackSolo(trackIndex: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_toggle_track_solo', { trackIndex });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].solo = !next.tracks[trackIndex].solo;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineToggleTrackArm(trackIndex: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_toggle_track_arm', { trackIndex });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  if (next.tracks[trackIndex]) {
    next.tracks[trackIndex].armed = !next.tracks[trackIndex].armed;
    pushTimelineState(next);
  }
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineSetMasterGain(gain: number): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_set_master_gain', { gain });
  }
  const next = JSON.parse(JSON.stringify(mockTimelineState.timeline)) as TimelineDto;
  next.master_gain = Math.max(0, Math.min(4, gain));
  pushTimelineState(next);
  return JSON.parse(JSON.stringify(mockTimelineState.timeline));
}


export async function timelineImportAudio(path: string): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('timeline_import_audio', { path });
  }
  throw new Error('Timeline import requires the desktop app.');
}

export async function timelineExport(
  path: string,
  format: string,
): Promise<ExportTimelineReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<ExportTimelineReport>('timeline_export', { path, format });
  }
  throw new Error('Timeline export requires the desktop app.');
}
