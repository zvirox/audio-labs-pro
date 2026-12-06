/**
 * Audio Labs Pro - Effects & Plugin Hosting Workspace
 *
 * Dedicated subtabs:
 * - `eq`: Parametric EQ & Hum Notch + live BiquadChain frequency response curve
 * - `dynamics`: Multiband Compressor, De-Esser & Broadcast Peak Limiter
 * - `spatial`: 6-Stage Vocal Cleanup Chain topology + Batch Macro Runner
 * - `vst`: Real OS CLAP / LV2 / VST3 plugin discovery + X11 window bridge status
 */

import { useState, useEffect, useCallback } from 'react';
import { Card } from '../kit/Card';
import { Button } from '../kit/Button';
import { Slider } from '../kit/Slider';
import { Input } from '../kit/Input';
import {
  getEffectsChain,
  getDiscoveredPlugins,
  getEffectsResponse,
  runDspMacro,
} from '../ipc/client';
import type {
  EffectStage,
  DiscoveredPlugin,
  BiquadBandDto,
  BiquadResponseDto,
  MacroJobReportDto,
} from '../ipc/types';
import { FrequencyResponseCanvas } from '../components/FrequencyResponseCanvas';
import {
  Wand2,
  RefreshCw,
  Power,
  Plug,
  Gauge,
} from 'lucide-react';

export interface EffectsWorkspaceProps {
  subtab?: string;
}

export function EffectsWorkspace({ subtab = 'eq' }: EffectsWorkspaceProps) {
  const [stages, setStages] = useState<EffectStage[]>([]);
  const [plugins, setPlugins] = useState<DiscoveredPlugin[]>([]);
  const [isRescanning, setIsRescanning] = useState<boolean>(false);
  const [formatFilter, setFormatFilter] = useState<'ALL' | 'CLAP' | 'LV2' | 'VST3'>('ALL');
  const [activeStageId, setActiveStageId] = useState<string>('parametric_eq');
  const [response, setResponse] = useState<BiquadResponseDto | null>(null);
  const [macroInput, setMacroInput] = useState('');
  const [macroOutput, setMacroOutput] = useState('');
  const [macroEffect, setMacroEffect] = useState('voice_cleanup');
  const [macroReport, setMacroReport] = useState<MacroJobReportDto | null>(null);
  const [macroBusy, setMacroBusy] = useState(false);
  const [macroNotice, setMacroNotice] = useState<string | null>(null);

  const scanPlugins = useCallback(async () => {
    setIsRescanning(true);
    try {
      const found = await getDiscoveredPlugins();
      setPlugins(found);
    } catch (err) {
      console.error('Plugin rescan failed:', err);
    } finally {
      setIsRescanning(false);
    }
  }, []);

  useEffect(() => {
    getEffectsChain().then((s) => {
      setStages(s);
      if (s.length > 2) setActiveStageId(s[2].id);
    });
    scanPlugins();
  }, [scanPlugins]);

  // Sync default selected stage when navigating between DSP subtabs
  useEffect(() => {
    if (subtab === 'eq') setActiveStageId('parametric_eq');
    else if (subtab === 'dynamics') setActiveStageId('compressor');
    else if (subtab === 'time') setActiveStageId('delay');
  }, [subtab]);

  const toggleStage = (id: string) => {
    setStages((prev) =>
      prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s))
    );
  };

  const handleMacro = async () => {
    if (!macroInput.trim() || !macroOutput.trim()) {
      setMacroNotice('Set an input and output directory first');
      return;
    }
    setMacroBusy(true);
    setMacroNotice(null);
    try {
      setMacroReport(
        await runDspMacro({
          input_dir: macroInput.trim(),
          output_dir: macroOutput.trim(),
          overwrite: false,
          steps: [{ effect_id: macroEffect.trim() || 'gain', params: {} }],
        })
      );
    } catch (error) {
      setMacroNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setMacroBusy(false);
    }
  };

  const activeStage = stages.find((s) => s.id === activeStageId) || stages[0];

  const bandsForStage = (stage: EffectStage | undefined): BiquadBandDto[] => {
    if (!stage) return [];
    if (stage.id === 'parametric_eq') {
      return [
        {
          filter_type: 'lowshelf',
          frequency_hz: 120,
          q: 0.7,
          gain_db: stage.params.lowGain ?? 0,
          enabled: stage.enabled,
        },
        {
          filter_type: 'peaking',
          frequency_hz: 1_000,
          q: 1,
          gain_db: stage.params.midGain ?? 0,
          enabled: stage.enabled,
        },
        {
          filter_type: 'highshelf',
          frequency_hz: stage.params.highFreq ?? 8_500,
          q: 0.7,
          gain_db: stage.params.highGain ?? 0,
          enabled: stage.enabled,
        },
      ];
    }
    const frequency = stage.params.frequency ?? stage.params.freq ?? stage.params.highFreq ?? 1_000;
    const gain = stage.params.gain ?? stage.params.reduction ?? stage.params.threshold ?? 0;
    return [
      { filter_type: 'peaking', frequency_hz: frequency, q: 1, gain_db: gain, enabled: stage.enabled },
    ];
  };

  useEffect(() => {
    let cancelled = false;
    getEffectsResponse(bandsForStage(activeStage))
      .then((data) => {
        if (!cancelled) setResponse(data);
      })
      .catch((error) => console.error('Failed to compute EQ response:', error));
    return () => {
      cancelled = true;
    };
  }, [activeStage]);

  const setStageParam = (stageId: string, key: string, value: number) => {
    setStages((prev) =>
      prev.map((stage) =>
        stage.id === stageId ? { ...stage, params: { ...stage.params, [key]: value } } : stage
      )
    );
  };

  /** Plain-word labels for effect parameters (no raw camelCase on screen). */
  const paramLabel = (name: string): string => {
    const known: Record<string, string> = {
      lowGain: 'Low',
      midGain: 'Mid',
      highGain: 'High',
      highFreq: 'High freq',
      delay_ms: 'Delay time',
      feedback: 'Feedback',
      mix: 'Mix',
      room_size: 'Room size',
      damping: 'Damping',
      frequency: 'Frequency',
      gain: 'Gain',
      threshold: 'Threshold',
      ratio: 'Ratio',
      reduction: 'Reduction',
    };
    if (known[name]) return known[name];
    return name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');
  };

  const sliderFor = (name: string) => {
    if (name.toLowerCase().includes('freq')) {
      return { min: 20, max: 20_000, step: 10, unit: 'Hz' };
    }
    if (name === 'delay_ms') {
      return { min: 0, max: 2_000, step: 10, unit: 'ms' };
    }
    if (name === 'feedback') {
      return { min: 0, max: 0.95, step: 0.05, unit: '' };
    }
    if (name === 'mix') {
      return { min: 0, max: 1, step: 0.05, unit: '' };
    }
    if (name === 'room_size' || name === 'damping') {
      return { min: 0, max: 1, step: 0.05, unit: '' };
    }
    if (name.toLowerCase().includes('sensitivity') || name.toLowerCase().includes('ratio')) {
      return { min: 0, max: 12, step: 0.1, unit: '' };
    }
    if (name.toLowerCase().includes('attack') || name.toLowerCase().includes('release')) {
      return { min: 1, max: 400, step: 1, unit: 'ms' };
    }
    return { min: -36, max: 12, step: 0.5, unit: 'dB' };
  };

  const visiblePlugins = plugins.filter(
    (p) => formatFilter === 'ALL' || p.format.toUpperCase() === formatFilter
  );

  const dynamicsStages = stages.filter((s) =>
    ['de_esser', 'compressor', 'peak_limiter'].includes(s.id)
  );

  const timeStages = stages.filter((s) => ['delay', 'echo', 'reverb'].includes(s.id));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[20px] font-semibold leading-7 text-fg flex items-center gap-2">
          {subtab === 'vst' ? (
            <Plug className="w-4 h-4 text-[var(--color-accent)]" />
          ) : subtab === 'dynamics' ? (
            <Gauge className="w-4 h-4 text-[var(--color-accent)]" />
          ) : (
            <Wand2 className="w-4 h-4 text-[var(--color-accent)]" />
          )}
          {subtab === 'eq' && 'Parametric EQ'}
          {subtab === 'time' && 'Time Effects'}
          {subtab === 'dynamics' && 'Dynamics'}
          {subtab === 'spatial' && 'Cleanup & Macros'}
          {subtab === 'vst' && 'Plugins'}
        </h2>
        <p className="text-[13px] text-secondary mt-1">
          {subtab === 'eq' && 'Tonal balance and live response curve.'}
          {subtab === 'dynamics' && 'Range, sibilance and peak ceiling.'}
          {subtab === 'spatial' && 'Signal path and directory-wide macros.'}
          {subtab === 'time' && 'Delay, echo and reverb sends.'}
          {subtab === 'vst' && 'System CLAP, LV2 and VST3 scan.'}
        </p>
      </div>

      {/* Subtab 1: Parametric EQ */}
      {subtab === 'eq' && (
        <div className="space-y-6">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5">
              {activeStage && (
                <Card title={`${activeStage.name}`} subtitle="Live parameters">
                  <div className="space-y-4 text-xs">
                    {Object.entries(activeStage.params).map(([paramName, paramVal]) => {
                      const config = sliderFor(paramName);
                      return (
                        <Slider
                          key={paramName}
                          label={paramLabel(paramName)}
                          min={config.min}
                          max={config.max}
                          step={config.step}
                          value={paramVal}
                          onChange={(value) => setStageParam(activeStage.id, paramName, value)}
                          unit={config.unit}
                        />
                      );
                    })}
                    <div className="pt-2 border-t border-[var(--color-border)] flex items-center justify-between">
                      <span className="text-[12px] font-mono text-muted">
                        {activeStage.enabled ? 'In Signal Path' : 'Bypassed'}
                      </span>
                      <Button variant="secondary" size="xs" onClick={() => toggleStage(activeStage.id)}>
                        {activeStage.enabled ? 'Bypass Stage' : 'Enable Stage'}
                      </Button>
                    </div>
                  </div>
                </Card>
              )}
            </div>

            <div className="lg:col-span-7">
              <Card title="Frequency Response" subtitle="Magnitude and phase">
                <FrequencyResponseCanvas response={response} />
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* Subtab 2: Multiband Compressor & Dynamics */}
      {subtab === 'dynamics' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {dynamicsStages.map((stage) => (
            <Card
              key={stage.id}
              title={stage.name}
              subtitle={stage.enabled ? 'Online' : 'Bypassed'}
            >
              <div className="space-y-4 text-xs">
                {Object.entries(stage.params).map(([paramName, paramVal]) => {
                  const config = sliderFor(paramName);
                  return (
                    <Slider
                      key={paramName}
                      label={paramLabel(paramName)}
                      min={config.min}
                      max={config.max}
                      step={config.step}
                      value={paramVal}
                      onChange={(value) => setStageParam(stage.id, paramName, value)}
                      unit={config.unit}
                    />
                  );
                })}
                <div className="pt-2 border-t border-[var(--color-border)] flex items-center justify-between">
                  <span className="font-mono text-[12px] text-muted">
                    True Peak Guard: -1.0 dBFS
                  </span>
                  <Button
                    variant={stage.enabled ? 'primary' : 'secondary'}
                    size="xs"
                    onClick={() => toggleStage(stage.id)}
                  >
                    {stage.enabled ? 'Active' : 'Bypass'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Subtab 3: Acoustics & Cleanup Chain */}
      {subtab === 'spatial' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6">
            <Card title="Vocal Cleanup Signal Chain" subtitle="Six broadcast stages">
              <div className="space-y-2 text-xs">
                {stages.map((stage, idx) => (
                  <div
                    key={stage.id}
                    className="p-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-muted w-4">{idx + 1}</span>
                      <div>
                        <div className="font-medium text-fg">{stage.name}</div>
                        <div className="text-[12px] font-mono text-muted">{stage.category}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleStage(stage.id)}
                      className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                        stage.enabled
                          ? 'bg-primary-tint text-primary-text border-border-strong'
                          : 'bg-surface-2 text-faint border-border'
                      }`}
                    >
                      <Power className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="lg:col-span-6">
            <Card title="Batch DSP Macros" subtitle="Directory queue runner">
              <div className="space-y-3 text-xs">
                <Input
                  label="Input directory"
                  placeholder="/path/to/source-takes"
                  value={macroInput}
                  onChange={(event) => setMacroInput(event.target.value)}
                />
                <Input
                  label="Output directory"
                  placeholder="/path/to/processed"
                  value={macroOutput}
                  onChange={(event) => setMacroOutput(event.target.value)}
                />
                <Input
                  label="Effect id"
                  placeholder="voice_cleanup"
                  value={macroEffect}
                  onChange={(event) => setMacroEffect(event.target.value)}
                />
                <Button variant="primary" size="xs" onClick={handleMacro} disabled={macroBusy}>
                  {macroBusy ? 'Running...' : 'Run Macro Batch'}
                </Button>
                {macroNotice && <div className="text-[12px] text-amber">{macroNotice}</div>}
                {macroReport && (
                  <div className="pt-2 border-t border-[var(--color-border)] font-mono text-[12px] text-[var(--color-fg-muted)] space-y-1">
                    <div>
                      Processed {macroReport.report.succeeded}/{macroReport.report.processed} files
                    </div>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Subtab: Time-based effects (Delay, Multi-Tap Echo, Reverb) */}
      {subtab === 'time' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {timeStages.map((stage) => (
            <Card
              key={stage.id}
              title={stage.name}
              subtitle={stage.enabled ? 'Online' : 'Bypassed'}
            >
              <div className="space-y-4 text-xs">
                {Object.entries(stage.params).map(([paramName, paramVal]) => {
                  const config = sliderFor(paramName);
                  return (
                    <Slider
                      key={paramName}
                      label={paramLabel(paramName)}
                      min={config.min}
                      max={config.max}
                      step={config.step}
                      value={paramVal}
                      onChange={(value) => setStageParam(stage.id, paramName, value)}
                      unit={config.unit}
                    />
                  );
                })}
                <div className="pt-2 border-t border-[var(--color-border)] flex items-center justify-between">
                  <Button
                    variant={stage.enabled ? 'primary' : 'secondary'}
                    size="xs"
                    onClick={() => toggleStage(stage.id)}
                  >
                    {stage.enabled ? 'Active' : 'Bypass'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Subtab 4: Hosted CLAP / LV2 / VST3 Plugins */}
      {subtab === 'vst' && (
        <Card
          title="System Audio Plugins (CLAP / LV2 / VST3)"
          subtitle={`${visiblePlugins.length} found in system paths`}
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {(['ALL', 'CLAP', 'LV2', 'VST3'] as const).map((fmt) => (
                  <Button
                    key={fmt}
                    variant={formatFilter === fmt ? 'primary' : 'secondary'}
                    size="xs"
                    onClick={() => setFormatFilter(fmt)}
                  >
                    {fmt}
                  </Button>
                ))}
              </div>
              <Button
                variant="secondary"
                size="xs"
                onClick={scanPlugins}
                disabled={isRescanning}
                leftIcon={<RefreshCw className={`w-4 h-4 ${isRescanning ? 'animate-spin' : ''}`} />}
              >
                {isRescanning ? 'Scanning...' : 'Rescan Plugins'}
              </Button>
            </div>

            {visiblePlugins.length === 0 ? (
              <div className="p-8 text-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-muted space-y-1">
                <div className="font-medium text-fg">No {formatFilter === 'ALL' ? '' : `${formatFilter} `}plugins found on system</div>
                <div className="text-[12px] font-mono">
                  Scanned: ~/.clap, /usr/lib/clap, ~/.lv2, ~/.vst3
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {visiblePlugins.map((plugin) => (
                  <div
                    key={plugin.id}
                    className="p-3 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--color-fg)]">{plugin.name}</div>
                      <div className="text-[12px] font-mono text-[var(--color-fg-muted)] truncate">
                        {plugin.vendor} · {plugin.category}
                        {plugin.path ? ` · ${plugin.path}` : ''}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded font-mono text-[12px] font-medium bg-primary-tint text-primary-text border border-border-strong shrink-0">
                      {plugin.format}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
