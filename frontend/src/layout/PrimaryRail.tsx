import React from 'react';
import {
  Activity,
  BookOpen,
  Film,
  Home,
  Layers,
  Mic,
  Settings,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { Sidebar, type SidebarItem } from '../components/linear/Sidebar';

export interface WorkspaceItem {
  id: string;
  name: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  shortcut: string;
  desc: string;
}

export const DASHBOARD_ITEM: WorkspaceItem = {
  id: 'dashboard',
  name: 'Dashboard',
  icon: Home,
  shortcut: 'Ctrl+0',
  desc: 'Home overview with telemetry, studio metrics, and quick navigation',
};

export const WORKSPACE_LIST: WorkspaceItem[] = [
  { id: 'voice', name: 'Voice Studio', icon: Mic, shortcut: 'Ctrl+1', desc: 'Neural voice cloning, TTS synthesis, and pronunciation lexicon' },
  { id: 'multitrack', name: 'Multitrack DAW', icon: Layers, shortcut: 'Ctrl+2', desc: 'Non-linear multitrack arranger, clip envelopes, and zero-latency mixing' },
  { id: 'audiobook', name: 'Audiobook Lab', icon: BookOpen, shortcut: 'Ctrl+3', desc: 'Long-form narrative, multi-cast tagging, and ACX loudness compliance' },
  { id: 'dubbing', name: 'Video Dubbing', icon: Film, shortcut: 'Ctrl+4', desc: 'Video playback sync, stem isolation, and ADR dialog replacement' },
  { id: 'tools', name: 'Batch & Repair', icon: Wrench, shortcut: 'Ctrl+5', desc: 'Spectral de-noising, click removal, and batch audio normalizer' },
  { id: 'effects', name: 'DSP & Effects', icon: Sparkles, shortcut: 'Ctrl+6', desc: 'Parametric EQ, multiband compression, and VST/LV2 plugin hosting' },
  { id: 'settings', name: 'Preferences', icon: Settings, shortcut: 'Ctrl+7', desc: 'Audio hardware devices, buffer sizes, MCP agents, and window preferences' },
];

/** Bottom-of-sidebar utility entry: live engine/automation status. */
export const SYSTEM_HEALTH_ITEM: WorkspaceItem = {
  id: 'system_health',
  name: 'System Health',
  icon: Activity,
  shortcut: 'Ctrl+8',
  desc: 'Live engine, automation and host status',
};

/**
 * Sub-pages per workspace, shown both as the sidebar dropdown groups and as
 * the horizontal subtab bar. Single source of truth for both navigations.
 */
export const WORKSPACE_SUBTABS: Record<string, { id: string; label: string }[]> = {
  voice: [
    { id: 'cloning', label: 'Cloning' },
    { id: 'tts', label: 'Speech' },
    { id: 'models', label: 'Models' },
    { id: 'lexicon', label: 'Lexicon' },
    { id: 'batch', label: 'Takes' },
  ],
  multitrack: [
    { id: 'arranger', label: 'Arranger' },
    { id: 'mixer', label: 'Mixer' },
    { id: 'markers', label: 'Markers' },
    { id: 'automation', label: 'Envelopes' },
  ],
  audiobook: [
    { id: 'script', label: 'Script' },
    { id: 'characters', label: 'Cast' },
    { id: 'acx_qa', label: 'ACX QA' },
    { id: 'm4b_export', label: 'M4B' },
  ],
  dubbing: [
    { id: 'video_sync', label: 'Video' },
    { id: 'stem_sep', label: 'Stems' },
    { id: 'adr', label: 'ADR' },
    { id: 'burn_in', label: 'Remux' },
  ],
  tools: [
    { id: 'captures', label: 'Captures' },
    { id: 'denoise', label: 'De-Noise' },
    { id: 'clicks', label: 'Clicks' },
    { id: 'loudness', label: 'Normalize' },
    { id: 'tempo_pitch', label: 'Tempo & Pitch' },
  ],
  effects: [
    { id: 'eq', label: 'EQ' },
    { id: 'dynamics', label: 'Dynamics' },
    { id: 'spatial', label: 'Cleanup' },
    { id: 'time', label: 'Time' },
    { id: 'vst', label: 'Plugins' },
  ],
  settings: [
    { id: 'audio_dev', label: 'Audio' },
    { id: 'models_cat', label: 'Models' },
    { id: 'mcp_agents', label: 'MCP' },
    { id: 'appearance', label: 'Window' },
    { id: 'shortcuts', label: 'Shortcuts' },
  ],
};

interface PrimaryRailProps {
  activeWorkspace: string;
  activeSubtabId?: string;
  onSelectWorkspace: (id: string) => void;
  onSelectSubtab?: (workspaceId: string, subtabId: string) => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

function toSidebarItem(ws: WorkspaceItem): SidebarItem {
  return {
    id: ws.id,
    label: ws.name,
    icon: ws.icon as SidebarItem['icon'],
    children: WORKSPACE_SUBTABS[ws.id],
  };
}

export function PrimaryRail({
  activeWorkspace,
  activeSubtabId,
  onSelectWorkspace,
  onSelectSubtab,
  onOpenCommandPalette,
  onOpenShortcuts,
  collapsed = false,
  onToggleCollapse = () => {},
}: PrimaryRailProps) {
  const studioItems = WORKSPACE_LIST.filter((w) => w.id !== 'settings').map(toSidebarItem);
  const utilityItems = [toSidebarItem(SYSTEM_HEALTH_ITEM), toSidebarItem(WORKSPACE_LIST[WORKSPACE_LIST.length - 1])];

  return (
    <Sidebar
      dashboardItem={toSidebarItem(DASHBOARD_ITEM)}
      workspaces={studioItems}
      utilityItems={utilityItems}
      activeId={activeWorkspace}
      activeSubtabId={activeSubtabId}
      onSelect={onSelectWorkspace}
      onSelectSubtab={onSelectSubtab}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
      onOpenCommandPalette={onOpenCommandPalette}
      onOpenShortcuts={onOpenShortcuts}
    />
  );
}
