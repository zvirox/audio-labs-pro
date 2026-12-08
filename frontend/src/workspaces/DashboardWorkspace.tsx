import {
  AudioWaveform,
  ArrowRight,
  BookOpen,
  Captions,
  Cpu,
  Film,
  Mic,
  Sliders,
  Speech,
  Wand2,
} from 'lucide-react';

import type { ComponentType } from 'react';

interface DashboardWorkspaceProps {
  theme: 'dark' | 'light';
  onOpenFeature: (id: string, subtab?: string) => void;
}

type FeatureArtKind =
  | 'voiceprint'
  | 'text-to-speech'
  | 'faders'
  | 'book'
  | 'film'
  | 'speech-to-text';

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
  /** Hero cards are the large floating tier; compact cards stay flat rows. */
  tier: 'hero' | 'compact';
  art?: FeatureArtKind;
}

/**
 * Six hero cards + three compact cards (DESIGN.md §4.2 hero tier): the ALP
 * hierarchy is intentionally not a uniform 3+6 grid. Each hero points at a
 * subtab that exists in App.tsx.
 */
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
    tier: 'hero',
    art: 'voiceprint',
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
    tier: 'hero',
    art: 'text-to-speech',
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
    tier: 'hero',
    art: 'faders',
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
    tier: 'hero',
    art: 'book',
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
    tier: 'hero',
    art: 'film',
  },
  {
    id: 6,
    title: 'Transcribe',
    description: 'Turn recordings into text',
    workspace: 'tools',
    subtab: 'captures',
    icon: Captions,
    tile: 'var(--tile-sky)',
    tint: 'var(--sky-text)',
    tier: 'hero',
    art: 'speech-to-text',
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
    tier: 'compact',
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
    tier: 'compact',
  },
  {
    id: 9,
    title: 'Models',
    description: 'Manage local model weights',
    workspace: 'voice',
    subtab: 'models',
    icon: Cpu,
    tile: 'var(--tile-purple)',
    tint: 'var(--purple)',
    tier: 'compact',
  },
];

/**
 * Original line artwork for the hero cards — one flat stroke motif each,
 * drawn in the card's series colour at reduced opacity. No gradients, no
 * copied reference art; decorative only (`aria-hidden`).
 */
function FeatureArt({ kind }: { kind: FeatureArtKind }) {
  const common = {
    className: 'max-[560px]:hidden',
    width: 118,
    height: 52,
    viewBox: '0 0 150 52',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    'aria-hidden': true,
  };

  switch (kind) {
    case 'voiceprint':
      return (
        <svg {...common}>
          <circle cx="104" cy="26" r="5" fill="currentColor" stroke="none" opacity=".55" />
          <circle cx="104" cy="26" r="11" strokeDasharray="26 9" transform="rotate(35 104 26)" opacity=".95" />
          <circle cx="104" cy="26" r="17" strokeDasharray="34 13" transform="rotate(160 104 26)" opacity=".75" />
          <circle cx="104" cy="26" r="23" strokeDasharray="42 18" transform="rotate(285 104 26)" opacity=".5" />
        </svg>
      );
    case 'text-to-speech':
      return (
        <svg {...common}>
          <rect x="16" y="12" width="46" height="5" rx="2.5" opacity=".95" />
          <rect x="16" y="23" width="34" height="5" rx="2.5" opacity=".7" />
          <rect x="16" y="34" width="40" height="5" rx="2.5" opacity=".5" />
          <path d="M74 20l7 6-7 6" opacity=".8" />
          <circle cx="100" cy="15" r="3" fill="currentColor" stroke="none" opacity=".95" />
          <circle cx="114" cy="26" r="3" fill="currentColor" stroke="none" opacity=".75" />
          <circle cx="128" cy="37" r="3" fill="currentColor" stroke="none" opacity=".55" />
        </svg>
      );
    case 'faders':
      return (
        <svg {...common}>
          <path d="M40 8v36M70 8v36M100 8v36M130 8v36" opacity=".55" />
          <path d="M34 8h12M64 8h12M94 8h12M124 8h12M34 44h12M64 44h12M94 44h12M124 44h12" opacity=".8" />
          <circle cx="40" cy="18" r="4.5" fill="var(--bg-surface-2)" opacity=".95" />
          <circle cx="70" cy="31" r="4.5" fill="var(--bg-surface-2)" opacity=".85" />
          <circle cx="100" cy="24" r="4.5" fill="var(--bg-surface-2)" opacity=".75" />
          <circle cx="130" cy="38" r="4.5" fill="var(--bg-surface-2)" opacity=".65" />
        </svg>
      );
    case 'book':
      return (
        <svg {...common}>
          <path d="M32 16C46 10 60 10 75 16v24c-15-6-29-6-43 0z" opacity=".95" />
          <path d="M75 16c15-6 29-6 43 0v24c-14-6-28-6-43 0z" opacity=".75" />
          <path d="M75 16v24" opacity=".9" />
          <path d="M41 23h22M41 30h16M87 23h22M87 30h16" opacity=".55" />
          <path d="M48 4v6M62 2v8M76 4v6" opacity=".8" />
        </svg>
      );
    case 'film':
      return (
        <svg {...common}>
          <rect x="30" y="8" width="90" height="36" rx="5" opacity=".9" />
          <rect x="36" y="13" width="5" height="4" rx="1" opacity=".7" />
          <rect x="36" y="24" width="5" height="4" rx="1" opacity=".7" />
          <rect x="36" y="35" width="5" height="4" rx="1" opacity=".7" />
          <path d="M66 19l14 7-14 7z" fill="currentColor" stroke="none" opacity=".85" />
          <rect x="88" y="35" width="24" height="4" rx="2" opacity=".65" />
        </svg>
      );
    case 'speech-to-text':
      return (
        <svg {...common}>
          <path d="M22 20v12M34 14v24M46 19v14" opacity=".8" />
          <path d="M62 20l7 6-7 6" opacity=".8" />
          <rect x="84" y="12" width="46" height="5" rx="2.5" opacity=".95" />
          <rect x="84" y="23" width="34" height="5" rx="2.5" opacity=".7" />
          <rect x="84" y="34" width="40" height="5" rx="2.5" opacity=".5" />
        </svg>
      );
  }
}

function HeroFeatureCard({ feature, onOpen }: { feature: FeatureCard; onOpen: () => void }) {
  const Icon = feature.icon;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`Open ${feature.title}`}
      className="group relative flex h-[172px] flex-col rounded-[var(--radius-hero)] border border-border-strong bg-surface-2 p-4 text-left shadow-card transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
    >
      <span className="flex items-start justify-between gap-3">
        <span
          aria-hidden="true"
          className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl border border-border-strong"
          style={{ backgroundColor: feature.tile, color: feature.tint }}
        >
          <Icon className="h-6 w-6" />
        </span>
        {feature.art && (
          <span style={{ color: feature.tint }} className="opacity-80">
            <FeatureArt kind={feature.art} />
          </span>
        )}
      </span>
      <span className="mt-auto min-w-0">
        <span className="block text-[16px] font-semibold leading-[22px] text-fg">
          {feature.title}
        </span>
        <span className="mt-0.5 block truncate pr-7 text-[13px] leading-5 text-muted">
          {feature.description}
        </span>
      </span>
      <ArrowRight
        aria-hidden="true"
        className="absolute bottom-4 right-4 h-4 w-4 text-faint transition-colors group-hover:text-muted"
      />
    </button>
  );
}

function CompactFeatureCard({ feature, onOpen }: { feature: FeatureCard; onOpen: () => void }) {
  const Icon = feature.icon;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`Open ${feature.title}`}
      className="group flex items-center gap-3 rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
    >
      <span
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-strong"
        style={{ backgroundColor: feature.tile, color: feature.tint }}
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold leading-5 text-fg">{feature.title}</span>
        <span className="mt-px block truncate text-[12px] leading-4 text-muted">
          {feature.description}
        </span>
      </span>
      <ArrowRight
        aria-hidden="true"
        className="h-4 w-4 shrink-0 text-faint transition-colors group-hover:text-muted"
      />
    </button>
  );
}

export function DashboardWorkspace({ onOpenFeature }: DashboardWorkspaceProps) {
  const heroes = FEATURES.filter((f) => f.tier === 'hero');
  const compacts = FEATURES.filter((f) => f.tier === 'compact');

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 p-6">
      <header>
        <h1 className="text-[20px] font-semibold leading-7 text-fg">Studio</h1>
        <p className="mt-1 text-[13px] leading-5 text-muted">
          Everything runs locally on this machine.
        </p>
      </header>

      <nav aria-label="Primary features" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {heroes.map((feature) => (
          <HeroFeatureCard
            key={feature.id}
            feature={feature}
            onOpen={() => onOpenFeature(feature.workspace, feature.subtab)}
          />
        ))}
      </nav>

      <nav aria-label="More features" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {compacts.map((feature) => (
          <CompactFeatureCard
            key={feature.id}
            feature={feature}
            onOpen={() => onOpenFeature(feature.workspace, feature.subtab)}
          />
        ))}
      </nav>

      {/* No "Recent projects" row: the backend exposes no project history yet,
          so there is nothing real to show under the launcher. */}
    </div>
  );
}
