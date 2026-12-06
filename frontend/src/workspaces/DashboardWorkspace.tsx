import {
  AudioWaveform,
  ArrowRight,
  BookOpen,
  Film,
  Mic,
  Sliders,
  Sparkles,
  Speech,
  Wand2,
} from 'lucide-react';

import type { ComponentType } from 'react';

interface DashboardWorkspaceProps {
  theme: 'dark' | 'light';
  onOpenFeature: (id: string, subtab?: string) => void;
}

interface FeatureCard {
  id: number;
  title: string;
  description: string;
  workspace: string;
  subtab: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** Flat tint token from DESIGN.md §4.4 (never green). */
  tile: string;
  /** Series text token used for the icon colour. */
  tint: string;
}

/** Nine launchers, each pointing at a subtab that exists in App.tsx. */
const FEATURES: FeatureCard[] = [
  {
    id: 1,
    title: 'Clone Voice',
    description: 'Clone a voice from a short sample',
    workspace: 'voice',
    subtab: 'cloning',
    icon: Mic,
    tile: 'var(--tile-primary)',
    tint: 'var(--primary-text)',
  },
  {
    id: 2,
    title: 'Speech',
    description: 'Turn text into natural speech',
    workspace: 'voice',
    subtab: 'tts',
    icon: Speech,
    tile: 'var(--tile-sky)',
    tint: 'var(--sky-text)',
  },
  {
    id: 3,
    title: 'Multitrack',
    description: 'Arrange and mix many tracks',
    workspace: 'multitrack',
    subtab: 'arranger',
    icon: AudioWaveform,
    tile: 'var(--tile-amber)',
    tint: 'var(--amber)',
  },
  {
    id: 4,
    title: 'Audiobook',
    description: 'Master long-form audiobooks',
    workspace: 'audiobook',
    subtab: 'script',
    icon: BookOpen,
    tile: 'var(--tile-purple)',
    tint: 'var(--purple)',
  },
  {
    id: 5,
    title: 'Dubbing',
    description: 'Sync and dub video audio',
    workspace: 'dubbing',
    subtab: 'video_sync',
    icon: Film,
    tile: 'var(--tile-pink)',
    tint: 'var(--pink)',
  },
  {
    id: 6,
    title: 'Transcribe',
    description: 'Turn recordings into text',
    workspace: 'tools',
    subtab: 'captures',
    icon: Speech,
    tile: 'var(--tile-sky)',
    tint: 'var(--sky-text)',
  },
  {
    id: 7,
    title: 'Effects',
    description: 'EQ, dynamics and plugin chains',
    workspace: 'effects',
    subtab: 'eq',
    icon: Sliders,
    tile: 'var(--tile-primary)',
    tint: 'var(--primary-text)',
  },
  {
    id: 8,
    title: 'Repair',
    description: 'Remove noise and clicks',
    workspace: 'tools',
    subtab: 'denoise',
    icon: Wand2,
    tile: 'var(--tile-amber)',
    tint: 'var(--amber)',
  },
  {
    id: 9,
    title: 'Models',
    description: 'Manage local model weights',
    workspace: 'voice',
    subtab: 'models',
    icon: Sparkles,
    tile: 'var(--tile-purple)',
    tint: 'var(--purple)',
  },
];

export function DashboardWorkspace({
  onOpenFeature,
}: DashboardWorkspaceProps) {

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 p-6">
      <header>
        <h1 className="text-[20px] font-semibold leading-7 text-fg">Studio</h1>
        <p className="mt-1 text-[13px] text-muted">
          Everything runs locally on this machine.
        </p>
      </header>

      <nav
        aria-label="Feature launcher"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        {FEATURES.map((feature) => (
          <button
            key={feature.id}
            type="button"
            onClick={() => onOpenFeature(feature.workspace, feature.subtab)}
            title={`Open ${feature.title}`}
            className="group flex items-start gap-3 rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
          >
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
              style={{ backgroundColor: feature.tile, color: feature.tint }}
            >
              <feature.icon className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="text-[14px] font-semibold text-fg">{feature.title}</span>
                <ArrowRight
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-muted opacity-0 transition-opacity group-hover:opacity-100"
                />
              </span>
              <span className="mt-0.5 block truncate text-[12px] text-muted">
                {feature.description}
              </span>
            </span>
          </button>
        ))}
      </nav>

      {/* Recent projects are shown only when the backend exposes real
          project history; there is no such data source yet, so the row is
          omitted rather than fabricated. */}
    </div>
  );
}