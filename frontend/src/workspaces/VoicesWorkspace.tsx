/// <reference types="vite/client" />
/**
 * Audio Labs Pro - Voices & Lexicon Workspace
 *
 * Dedicated views for:
 * - `cloning`: Voice profile library, acoustic tuning and consent-gated cloning
 * - `lexicon`: Pronunciation dictionary & [pause=...]/[emphasis] markup tester
 */

import { useState, useEffect } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Input } from '../kit/Input';
import { Slider } from '../kit/Slider';
import {
  applyPronunciationLexicon,
  desktopTtsSynthesize,
  getVoiceProfiles,
  previewLoad,
  previewPlay,
  isTauriEnvironment,
} from '../ipc/client';
import type { LexiconPreview, LexiconRule, VoiceProfile } from '../ipc/types';
import { CloningConsentModal } from './CloningConsentModal';
import {
  BookA,
  Play,
  Plus,
  ShieldCheck,
  Sliders,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';

/**
 * Browser previews get hardcoded demo profiles from the IPC layer
 * (`ipc/voice.ts`). They stay hidden unless fixtures are explicitly enabled, so
 * no production build presents fabricated voices (DESIGN.md Part 6 rule).
 */
const FIXTURES_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_ALP_DEV_FIXTURES === '1';

const FIELD_CLASS =
  'w-full rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px] text-fg focus:border-primary focus:outline-none';

const LABEL_CLASS = 'mb-1.5 block text-[12px] font-medium text-muted';

export interface VoicesWorkspaceProps {
  subtab?: string;
}

export function VoicesWorkspace({ subtab = 'cloning' }: VoicesWorkspaceProps) {
  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [synthNotice, setSynthNotice] = useState<string | null>(null);

  // Pronunciation Lexicon state
  const [rules, setRules] = useState<LexiconRule[]>([
    { word: 'ALSA', replacement: 'ahl-sah' },
    { word: 'LUFS', replacement: 'lufs' },
    { word: 'VST3', replacement: 'V-S-T three' },
  ]);
  const [newWord, setNewWord] = useState('');
  const [newReplacement, setNewReplacement] = useState('');
  const [lexiconInput, setLexiconInput] = useState(
    'Testing ALSA [pause=350ms] with [emphasis]VST3[/emphasis] loudness at -16 LUFS.'
  );
  const [lexiconResult, setLexiconResult] = useState<LexiconPreview | null>(null);

  useEffect(() => {
    getVoiceProfiles()
      .then((profs) => {
        // Demo fixtures only render in dev; production shows the real library.
        const visible = FIXTURES_ENABLED || isTauriEnvironment() ? profs : [];
        setProfiles(visible);
        if (visible.length > 0) setSelectedId(visible[0].id);
      })
      .catch(() => setSynthNotice('Could not load the voice library.'));
  }, []);

  useEffect(() => {
    if (subtab === 'lexicon') {
      applyPronunciationLexicon(rules, lexiconInput)
        .then(setLexiconResult)
        .catch(() => setSynthNotice('Could not preview the lexicon rules.'));
    }
  }, [subtab, rules, lexiconInput]);

  const activeProfile = profiles.find((p) => p.id === selectedId) || profiles[0];

  const handlePreviewVoice = async (id: string) => {
    setPlayingVoiceId(id);
    setSynthNotice(null);
    const prof = profiles.find((p) => p.id === id) || activeProfile;
    try {
      const report = await desktopTtsSynthesize(
        id,
        `Voice audition for ${prof?.name || id}.`,
        prof?.speed || 1.0
      );
      await previewLoad(report.path);
      await previewPlay();
      setSynthNotice(`Playing a ${report.duration_secs.toFixed(1)}s preview via ${report.engine}.`);
    } catch (error) {
      setSynthNotice(`Preview failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setPlayingVoiceId(null);
    }
  };

  const handleCreatedProfile = (newProfile: VoiceProfile) => {
    setProfiles((prev) => [newProfile, ...prev]);
    setSelectedId(newProfile.id);
  };

  const updateActiveParam = (field: keyof VoiceProfile, val: number | string) => {
    if (!activeProfile) return;
    setProfiles((prev) =>
      prev.map((p) => (p.id === activeProfile.id ? { ...p, [field]: val } : p))
    );
  };

  if (subtab === 'lexicon') {
    return (
      <div className="space-y-6">
        <header className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded bg-tile-primary text-primary-text">
            <BookA className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-[20px] font-semibold leading-7 text-fg">Dictionary</h1>
            <p className="mt-1 text-[13px] text-muted">Respelling rules and inline markup.</p>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <Card title="Rules" subtitle={`${rules.length} active`}>
              <div className="space-y-3">
                {rules.length === 0 ? (
                  <p className="text-[13px] text-muted">No rules yet.</p>
                ) : (
                  <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                    {rules.map((r, idx) => (
                      <div
                        key={`${r.word}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded border border-border bg-surface-2 p-2.5 font-mono text-[13px]"
                      >
                        <span className="min-w-0 truncate">
                          <strong className="text-fg">{r.word}</strong> →{' '}
                          <span className="text-primary-text">{r.replacement}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setRules((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded p-1 text-red-text hover:text-fg cursor-pointer"
                          title="Remove rule"
                          aria-label="Remove rule"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 border-t border-border pt-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label="Word"
                      placeholder="Word"
                      value={newWord}
                      onChange={(e) => setNewWord(e.target.value)}
                    />
                    <Input
                      label="Spoken Form"
                      placeholder="Spoken form"
                      value={newReplacement}
                      onChange={(e) => setNewReplacement(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => {
                      if (!newWord.trim() || !newReplacement.trim()) return;
                      setRules((prev) => [
                        ...prev,
                        { word: newWord.trim(), replacement: newReplacement.trim() },
                      ]);
                      setNewWord('');
                      setNewReplacement('');
                    }}
                  >
                    Add Rule
                  </Button>
                </div>
              </div>
            </Card>
          </div>

          <div className="space-y-4 lg:col-span-7">
            <Card title="Markup" subtitle="Live token preview">
              <div className="space-y-4">
                <div>
                  <label className={LABEL_CLASS} htmlFor="lexicon-input">
                    Script
                  </label>
                  <textarea
                    id="lexicon-input"
                    rows={4}
                    value={lexiconInput}
                    onChange={(e) => setLexiconInput(e.target.value)}
                    className="w-full resize-none rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-[13px] text-fg focus:border-primary focus:outline-none"
                  />
                </div>

                {lexiconResult && (
                  <>
                    <div className="space-y-1 rounded-md border border-border bg-surface-2 p-3">
                      <div className="text-[12px] font-medium text-muted">Output</div>
                      <div className="font-mono text-[13px] text-fg">
                        {lexiconResult.output_text}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[12px] font-medium text-muted">
                        Tokens ({lexiconResult.tokens.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {lexiconResult.tokens.map((tok, i) => (
                          <span
                            key={`${tok}-${i}`}
                            className="rounded border border-border bg-surface-2 px-2 py-1 font-mono text-[12px] text-primary-text"
                          >
                            {tok}
                          </span>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded bg-tile-primary text-primary-text">
            <Users className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-[20px] font-semibold leading-7 text-fg">Library</h1>
            <p className="mt-1 text-[13px] text-muted">Tune and preview installed voices.</p>
          </div>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => setIsModalOpen(true)}
          leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
        >
          Create Voice
        </Button>
      </header>

      {synthNotice && (
        <div className="rounded-md border border-border-strong bg-surface-2 p-3 font-mono text-[12px] text-sky-text">
          {synthNotice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Card title="Voices" subtitle={`${profiles.length} installed`}>
            {profiles.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-md border border-border bg-surface-2 px-4 py-8 text-center">
                <p className="text-[13px] text-muted">No voices yet.</p>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setIsModalOpen(true)}
                >
                  Create Voice
                </Button>
              </div>
            ) : (
              <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
                {profiles.map((profile) => {
                  const isSelected = profile.id === selectedId;
                  const isPlaying = playingVoiceId === profile.id;

                  return (
                    <div
                      key={profile.id}
                      onClick={() => setSelectedId(profile.id)}
                      className={`cursor-pointer space-y-2 rounded-md border p-3 text-[13px] transition-colors ${
                        isSelected
                          ? 'border-border-strong bg-surface-2'
                          : 'border-border bg-surface hover:border-border-strong'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-tint text-[12px] font-medium text-primary-text">
                            {profile.name.charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-fg">{profile.name}</div>
                            <div className="truncate font-mono text-[12px] text-muted capitalize">
                              {profile.kind} · {profile.language}
                            </div>
                          </div>
                        </div>

                        <Button
                          variant="icon"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePreviewVoice(profile.id);
                          }}
                          title="Preview voice"
                          aria-label="Preview voice"
                        >
                          {isPlaying ? (
                            <Volume2 className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Play className="h-4 w-4" aria-hidden="true" />
                          )}
                        </Button>
                      </div>

                      {profile.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {profile.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-surface-2 px-2 py-0.5 font-mono text-[12px] text-muted"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-2">
          {activeProfile ? (
            <Card
              title={activeProfile.name}
              subtitle={`${activeProfile.kind} · ${activeProfile.language}`}
            >
              <div className="space-y-6">
                {activeProfile.consent && (
                  <div className="flex items-start gap-3 rounded-md border border-border-strong bg-chip-sky p-3">
                    <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-sky" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <div className="text-[13px] font-medium text-fg">
                        Verified consent record
                      </div>
                      <div className="font-mono text-[12px] text-muted">
                        Speaker: {activeProfile.consent.speaker_name} · Attested by:{' '}
                        {activeProfile.consent.attested_by}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <h4 className="flex items-center gap-1.5 text-[14px] font-semibold text-fg">
                    <Sliders className="h-4 w-4 text-primary-text" aria-hidden="true" />
                    Tuning
                  </h4>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Slider
                      label="Speed"
                      min={0.5}
                      max={1.75}
                      step={0.05}
                      value={activeProfile.speed}
                      onChange={(v) => updateActiveParam('speed', v)}
                      formatValue={(v) => `${v.toFixed(2)}x`}
                    />
                    <Slider
                      label="Pitch"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={activeProfile.pitch}
                      onChange={(v) => updateActiveParam('pitch', v)}
                      unit="st"
                    />
                    <Slider
                      label="Energy"
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      value={activeProfile.energy}
                      onChange={(v) => updateActiveParam('energy', v)}
                      formatValue={(v) => `${(v * 100).toFixed(0)}%`}
                    />
                    <div>
                      <label className={LABEL_CLASS} htmlFor="active-emotion">
                        Tone
                      </label>
                      <select
                        id="active-emotion"
                        value={activeProfile.emotion}
                        onChange={(e) => updateActiveParam('emotion', e.target.value)}
                        className={FIELD_CLASS}
                      >
                        <option value="neutral">Neutral</option>
                        <option value="warm">Warm</option>
                        <option value="excited">Energetic</option>
                        <option value="whisper">Whisper</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
                  <span className="font-mono text-[12px] text-muted">
                    Profile ID: {activeProfile.id}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handlePreviewVoice(activeProfile.id)}
                    leftIcon={<Play className="h-4 w-4" aria-hidden="true" />}
                  >
                    Render Take
                  </Button>
                </div>
              </div>
            </Card>
          ) : (
            <Card title="Tuning">
              <p className="text-[13px] text-muted">No voice selected.</p>
            </Card>
          )}
        </div>
      </div>

      <CloningConsentModal
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onCreated={handleCreatedProfile}
      />
    </div>
  );
}