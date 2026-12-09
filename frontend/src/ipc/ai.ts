/**
 * Audio Labs Pro — IPC client: ai surface.
 * Split out of `client.ts` to stay under the file-length guard.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  TimelineDto,
  AiControlStatus,
  AiActivityEntry,
  PermissionTier,
  FileLoudnessReport,
  TranscriptionReport,
} from './types';
import { mockActivityLog, mockAiStatus } from './mock/state';
import { isTauriEnvironment } from './session';
import { timelineUndo } from './timeline';


export async function analyzeAudioFileLoudness(path: string): Promise<FileLoudnessReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<FileLoudnessReport>('analyze_audio_file_loudness', { path });
  }
  return {
    path,
    integrated_lufs: -18.4,
    peak_dbfs: -2.1,
    true_peak_dbfs: -1.9,
    duration_secs: 12.4,
    sample_rate: 48000,
    channels: 2,
  };
}


export async function desktopTranscribeAudio(path: string): Promise<TranscriptionReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TranscriptionReport>('desktop_transcribe_audio', { path });
  }
  return {
    path,
    text: 'Preview transcription of local audio take.',
    duration_secs: 6.4,
    segments: [
      {
        start_secs: 0.2,
        end_secs: 2.1,
        text: 'Preview transcription of local audio take.',
        words: [
          { word: 'Preview', start_secs: 0.2, end_secs: 0.8, confidence: 0.96 },
          { word: 'transcription', start_secs: 0.9, end_secs: 2.1, confidence: 0.95 },
        ],
      },
    ],
    engine: 'builtin-stt',
  };
}

// ---------------------------------------------------------------------------
// AI / Model Context Protocol (MCP) Attach Client
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// AI / Model Context Protocol (MCP) Attach Client
// ---------------------------------------------------------------------------





export async function getAiStatus(): Promise<AiControlStatus> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<AiControlStatus>('get_ai_status');
  }
  return { ...mockAiStatus };
}


export async function toggleAiControl(): Promise<AiControlStatus> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<AiControlStatus>('toggle_ai_control');
  }
  mockAiStatus.enabled = !mockAiStatus.enabled;
  if (mockAiStatus.enabled) {
    mockAiStatus.last_status = 'Dev mock: AI control toggled locally';
  } else {
    mockAiStatus.socket_path = null;
    mockAiStatus.token = null;
    mockAiStatus.last_status = 'AI attach standby: socket inactive';
  }
  return { ...mockAiStatus };
}


export async function setAiPermissionTier(tier: PermissionTier): Promise<AiControlStatus> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<AiControlStatus>('set_ai_permission_tier', { tier });
  }
  mockAiStatus.tier = tier;
  return { ...mockAiStatus };
}


export async function respondAiApproval(
  clientId: string,
  decision: 'session' | 'always' | 'deny',
  remember: boolean,
): Promise<boolean> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<boolean>('respond_ai_approval', {
      clientId,
      decision,
      remember,
    });
  }
  mockAiStatus.pending_clients = mockAiStatus.pending_clients.filter((c) => c !== clientId);
  if (decision !== 'deny') {
    mockAiStatus.trusted_clients.push(clientId);
  }
  return true;
}


export async function getAiActivityLog(): Promise<AiActivityEntry[]> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<AiActivityEntry[]>('get_ai_activity_log');
  }
  return [...mockActivityLog];
}


export async function undoAiChange(): Promise<TimelineDto> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<TimelineDto>('undo_ai_change');
  }
  return timelineUndo();
}


export async function onAiClientApproval(
  callback: (payload: { clientId: string }) => void,
): Promise<UnlistenFn> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await listen<{ clientId: string }>('ai_client_approval', (event) => {
      callback(event.payload);
    });
  }
  return () => {};
}


export async function onAiActivityEvent(
  callback: (entry: AiActivityEntry) => void,
): Promise<UnlistenFn> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await listen<AiActivityEntry>('ai_activity_event', (event) => {
      callback(event.payload);
    });
  }
  return () => {};
}
