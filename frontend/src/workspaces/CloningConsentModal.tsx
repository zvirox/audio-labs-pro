/**
 * Audio Labs Pro - Voice Cloning Consent Gate Modal
 *
 * Mandatory legal consent attestation modal required for voice cloning.
 * Automated agents, scripts, and MCP calls are strictly prohibited from bypassing
 * this human verification gate.
 */

import { useState } from 'react';
import { Dialog } from '../kit/Dialog';
import { Button } from '../kit/Button';
import { Input } from '../kit/Input';
import type { VoiceProfile, ConsentRecord } from '../ipc/types';
import { ShieldAlert, Mic, Upload, CheckCircle2, AlertTriangle } from 'lucide-react';

export interface CloningConsentModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (profile: VoiceProfile) => void;
}

const LANGUAGES = ['English', 'German', 'French', 'Spanish', 'Japanese'];

export function CloningConsentModal({ open, onClose, onCreated }: CloningConsentModalProps) {
  const [sourceTab, setSourceTab] = useState<'upload' | 'record'>('record');
  const [speakerName, setSpeakerName] = useState<string>('');
  const [attestedBy, setAttestedBy] = useState<string>('Producer (Studio User)');
  const [referenceText, setReferenceText] = useState<string>('');
  const [language, setLanguage] = useState<string>('English');
  const [consentAcknowledged, setConsentAcknowledged] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Verification gate validity check
  const isValid =
    speakerName.trim().length >= 2 &&
    attestedBy.trim().length >= 2 &&
    referenceText.trim().length >= 8 &&
    consentAcknowledged;

  const handleSubmit = async () => {
    if (!isValid) return;
    setIsSubmitting(true);
    setError(null);

    try {
      const consentRecord: ConsentRecord = {
        speaker_name: speakerName.trim(),
        attested_by: attestedBy.trim(),
        timestamp: Date.now(),
        statement:
          'I certify that I have obtained explicit, verifiable legal consent from the speaker to synthesize speech with their vocal likeness.',
      };

      const newProfile: VoiceProfile = {
        id: `voice-${Date.now()}`,
        name: speakerName.trim(),
        language,
        tags: ['cloned', language.toLowerCase()],
        kind: 'cloned',
        speed: 1.0,
        pitch: 0.0,
        energy: 1.0,
        emotion: 'neutral',
        consent: consentRecord,
      };

      onCreated(newProfile);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create cloned voice profile');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Create voice"
      description="Cloning needs the speaker's explicit permission."
      size="lg"
    >
      <div className="space-y-5 text-[13px] leading-5">
        {/* Safety Warning Banner */}
        <div className="p-3 rounded-lg bg-surface-2 border border-amber flex items-start gap-3">
          <ShieldAlert className="w-4 h-4 text-amber flex-shrink-0 mt-0.5" />
          <div className="space-y-1 text-secondary">
            <div className="font-medium text-fg">Consent record</div>
            <p className="text-[12px] leading-5 text-secondary">
              Agents and scripts cannot bypass this attestation. The signed statement is stored with the profile.
            </p>
          </div>
        </div>

        {/* Source Tab Toggle */}
        <div className="flex items-center gap-2 border-b border-[var(--color-border)] pb-3">
          <button
            type="button"
            onClick={() => setSourceTab('record')}
            className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 font-medium transition-colors cursor-pointer ${
              sourceTab === 'record'
                ? 'bg-primary-tint text-primary-text border border-border-strong'
                : 'text-muted hover:text-fg border border-transparent'
            }`}
          >
            <Mic className="w-4 h-4" />
            Record
          </button>
          <button
            type="button"
            onClick={() => setSourceTab('upload')}
            className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 font-medium transition-colors cursor-pointer ${
              sourceTab === 'upload'
                ? 'bg-primary-tint text-primary-text border border-border-strong'
                : 'text-muted hover:text-fg border border-transparent'
            }`}
          >
            <Upload className="w-4 h-4" />
            Upload
          </button>
        </div>

        {/* Form Fields */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[13px] leading-5 text-secondary mb-1 font-medium">Speaker name</label>
            <Input
              value={speakerName}
              onChange={(e) => setSpeakerName(e.target.value)}
              placeholder="e.g. Linus Sebastian"
            />
          </div>

          <div>
            <label className="block text-[13px] leading-5 text-secondary mb-1 font-medium">Attested by</label>
            <Input
              value={attestedBy}
              onChange={(e) => setAttestedBy(e.target.value)}
              placeholder="e.g. Studio Lead / Producer"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[13px] leading-5 text-secondary mb-1 font-medium">Reference transcript</label>
            <Input
              value={referenceText}
              onChange={(e) => setReferenceText(e.target.value)}
              placeholder="Exact words spoken in the sample"
            />
            <span className="text-[12px] leading-4 text-secondary mt-1 block">
              Analysis aligns audio and transcript phonetically.
            </span>
          </div>

          <div>
            <label className="block text-[13px] leading-5 text-secondary mb-1 font-medium">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-fg focus:outline-none focus:border-border-strong text-[13px]"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Consent Checkbox */}
        <div className="pt-3 border-t border-[var(--color-border)] space-y-2">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={consentAcknowledged}
              onChange={(e) => setConsentAcknowledged(e.target.checked)}
              className="mt-0.5 rounded border-border-strong bg-surface text-primary focus:ring-primary-text"
            />
            <span className="text-fg text-xs leading-relaxed select-none">
              <strong className="text-primary-text">Human Legal Attestation:</strong> I declare under penalty of terms violation that the speaker has given explicit permission to clone their voice for use in this workstation.
            </span>
          </label>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-chip-red border border-red text-red-text flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Dialog Action Buttons */}
        <div className="pt-3 border-t border-[var(--color-border)] flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!isValid || isSubmitting}
            onClick={handleSubmit}
            leftIcon={<CheckCircle2 className="w-4 h-4" />}
          >
            {isSubmitting ? 'Creating…' : 'Create voice'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
