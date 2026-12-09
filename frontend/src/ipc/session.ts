/**
 * Audio Labs Pro — IPC client: session surface.
 * Split out of `client.ts` to stay under the file-length guard.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ProjectSummary,
  WorkspaceState,
  DisplayReport,
  SessionRevisionPayload,
} from './types';
import { mockSessionState } from './mock/state';


export const isTauriEnvironment = (): boolean => {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
};

// In-memory demo state for browser mock mode



export async function getProjectSummary(): Promise<ProjectSummary> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<ProjectSummary>('get_project_summary');
  }

  return {
    id: 'prj_demo_voice_01',
    name: 'Voice Studio Demo (Browser Mock)',
    revision: mockSessionState.revision,
    sample_rate: 48000,
    duration_secs: 20.0,
    track_count: 2,
    clip_count: 4,
    undo_steps: 0,
    redo_steps: 0,
    is_dirty: mockSessionState.dirty,
  };
}


export async function getWorkspaceState(): Promise<WorkspaceState> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<WorkspaceState>('get_workspace_state');
  }
  return JSON.parse(JSON.stringify(mockSessionState.workspace));
}


export async function saveWorkspaceState(workspace: WorkspaceState): Promise<void> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    await invoke('save_workspace_state', { workspace });
    return;
  }
  mockSessionState.workspace = JSON.parse(JSON.stringify(workspace));
}


export async function resetWorkspaceLayout(): Promise<WorkspaceState> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<WorkspaceState>('reset_workspace_layout');
  }
  mockSessionState.workspace.panels = [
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
  ];
  return JSON.parse(JSON.stringify(mockSessionState.workspace));
}


export async function getDisplayReport(): Promise<DisplayReport> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<DisplayReport>('get_display_report');
  }
  return {
    session: 'wayland',
    desktop: 'Linux',
    handle: 'preview',
    detail: 'Opaque solid Linear window surface (compositor blur disabled by design standard).',
  };
}


export async function triggerDemoEdit(action: string): Promise<SessionRevisionPayload> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await invoke<SessionRevisionPayload>('trigger_demo_edit', { action });
  }

  mockSessionState.revision += 1;
  mockSessionState.dirty = true;
  const payload: SessionRevisionPayload = {
    revision: mockSessionState.revision,
    is_dirty: mockSessionState.dirty,
    reason: `Mock Edit: ${action}`,
  };

  window.dispatchEvent(new CustomEvent('session_revision_changed', { detail: payload }));
  return payload;
}


export async function listenSessionRevision(
  handler: (payload: SessionRevisionPayload) => void
): Promise<UnlistenFn> {
  if (!import.meta.env.DEV || isTauriEnvironment()) {
    return await listen<SessionRevisionPayload>('session_revision_changed', (event) => {
      handler(event.payload);
    });
  }

  const listener = (event: Event) => {
    const custom = event as CustomEvent<SessionRevisionPayload>;
    handler(custom.detail);
  };
  window.addEventListener('session_revision_changed', listener);
  return () => {
    window.removeEventListener('session_revision_changed', listener);
  };
}

// Mock transport state for browser testing
