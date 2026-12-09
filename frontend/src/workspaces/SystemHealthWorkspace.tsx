import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  CircuitBoard,
  Cpu,
  HardDrive,
  Layers,
  ShieldCheck,
  Sparkles,
  Thermometer,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import {
  getAiStatus,
  getHardwareProfile,
  getProjectSummary,
  getSystemStats,
} from '../ipc/client';
import type {
  AiControlStatus,
  HardwareProfile,
  ProjectSummary,
  SystemStats,
} from '../ipc/types';
import { readLinearCanvasTokens, useLinearCanvasTheme } from '../utils/linearCanvasTheme';

interface SystemHealthWorkspaceProps {
  isNative: boolean;
}

/** MCP tool surface size, kept in sync with the `alp-mcp` count assertion. */
const MCP_TOOL_COUNT = 88;

const POLL_MS = 1000;
/** 15 minutes of 1 Hz samples. */
const MAX_SAMPLES = 900;

interface TelemetrySample {
  cpu: number | null;
  ram: number;
}

function plural(count: number, singular: string, pluralForm: string) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
      <span className="text-[12px] leading-4 text-muted">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-[13px] leading-5 text-fg">
        {value}
      </span>
    </div>
  );
}

type HealthLevel = 'normal' | 'warm' | 'hot';

function healthLevel(stats: SystemStats | null): HealthLevel {
  if (!stats) return 'normal';
  const temp = stats.cpu_temp_celsius ?? 0;
  if (temp >= 90 || stats.ram_used_percent >= 92) return 'hot';
  if (temp >= 75 || stats.ram_used_percent >= 85) return 'warm';
  return 'normal';
}

const LEVEL_STYLE: Record<HealthLevel, { label: string; dot: string; text: string }> = {
  normal: { label: 'Normal', dot: 'var(--sky)', text: 'text-sky-text' },
  warm: { label: 'Warm', dot: 'var(--amber)', text: 'text-amber' },
  hot: { label: 'Hot', dot: 'var(--red)', text: 'text-red-text' },
};

interface StatCardProps {
  label: string;
  icon: LucideIcon;
  tile: string;
  tint: string;
  value: string;
  unit?: string;
  barPercent: number;
  barColor: string;
  sublabel: string;
}

function StatCard({ label, icon: Icon, tile, tint, value, unit, barPercent, barColor, sublabel }: StatCardProps) {
  return (
    <article className="min-w-0 rounded-xl border border-border-strong bg-surface-2 p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold leading-4 tracking-wide text-muted">{label}</span>
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-strong"
          style={{ backgroundColor: tile, color: tint }}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-3 text-[28px] font-semibold leading-8 tabular-nums text-fg">
        {value}
        {unit && <span className="ml-1 text-[13px] font-normal leading-5 text-muted">{unit}</span>}
      </div>
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-track" aria-hidden="true">
        <div
          className="h-full rounded-full transition-[width] duration-500"
          style={{ width: `${Math.min(100, Math.max(0, barPercent))}%`, backgroundColor: barColor }}
        />
      </div>
      <p className="mt-2 truncate text-[12px] leading-4 text-muted">{sublabel}</p>
    </article>
  );
}

/**
 * Live CPU/RAM telemetry on Canvas 2D (no chart library): two series over the
 * last 15 minutes of 1 Hz samples, drawn with the shared Linear canvas tokens.
 */
function TelemetryChart({ samples }: { samples: TelemetrySample[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeTick = useLinearCanvasTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const parent = canvas.parentElement;
      const width = Math.max(280, parent?.clientWidth ?? 720);
      const height = 220;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      const tokens = readLinearCanvasTokens();
      const pad = { left: 44, right: 12, top: 12, bottom: 28 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      const yFor = (pct: number) =>
        pad.top + ((100 - Math.max(0, Math.min(100, pct))) / 100) * plotH;

      ctx.clearRect(0, 0, width, height);
      ctx.lineWidth = 1;
      ctx.strokeStyle = tokens.border;
      ctx.fillStyle = tokens.textMuted;
      ctx.font = '12px Inter, sans-serif';
      for (const pct of [0, 25, 50, 75, 100]) {
        const y = yFor(pct);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();
        ctx.fillText(`${pct}%`, 4, y + 4);
      }

      const drawSeries = (values: (number | null)[], color: string) => {
        if (values.length < 2) return;
        const xAt = (i: number) =>
          width - pad.right - ((values.length - 1 - i) / MAX_SAMPLES) * plotW;
        ctx.beginPath();
        let started = false;
        values.forEach((value, i) => {
          if (value === null) {
            started = false;
            return;
          }
          const x = xAt(i);
          const y = yFor(value);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
      };

      const fillSeries = (values: (number | null)[], color: string, alpha: number) => {
        if (values.length < 2) return;
        const xAt = (i: number) =>
          width - pad.right - ((values.length - 1 - i) / MAX_SAMPLES) * plotW;
        ctx.beginPath();
        let started = false;
        let firstX = 0;
        let lastX = 0;
        values.forEach((value, i) => {
          if (value === null) return;
          const x = xAt(i);
          const y = yFor(value);
          if (!started) {
            ctx.moveTo(x, y);
            firstX = x;
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
          lastX = x;
        });
        if (!started) return;
        ctx.lineTo(lastX, pad.top + plotH);
        ctx.lineTo(firstX, pad.top + plotH);
        ctx.closePath();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = 1;
      };

      const ram = samples.map((s) => s.ram);
      const cpu = samples.map((s) => s.cpu);
      fillSeries(ram, tokens.purple, 0.12);
      fillSeries(cpu, tokens.sky, 0.14);
      drawSeries(ram, tokens.purple);
      drawSeries(cpu, tokens.sky);

      ctx.fillStyle = tokens.textMuted;
      ctx.font = '12px Inter, sans-serif';
      ctx.fillText('−15m', pad.left, height - 8);
      ctx.fillText('−10m', pad.left + plotW * 0.33, height - 8);
      ctx.fillText('−5m', pad.left + plotW * 0.66, height - 8);
      const nowLabel = 'now';
      ctx.fillText(nowLabel, width - pad.right - ctx.measureText(nowLabel).width, height - 8);

      if (samples.length < 2) {
        ctx.fillStyle = tokens.textSecondary;
        ctx.fillText('Collecting live readings…', pad.left + 8, pad.top + 20);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    return () => observer.disconnect();
  }, [samples, themeTick]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Live CPU load and memory usage over the last 15 minutes"
    />
  );
}

export function SystemHealthWorkspace({ isNative }: SystemHealthWorkspaceProps) {
  const [summary, setSummary] = useState<ProjectSummary | null>(null);
  const [aiStatus, setAiStatus] = useState<AiControlStatus | null>(null);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [samples, setSamples] = useState<TelemetrySample[]>([]);

  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getProjectSummary()
      .then(setSummary)
      .catch(() => setLoadError('Could not load the project summary.'));
    getAiStatus()
      .then(setAiStatus)
      .catch(() => setLoadError('Could not load AI control status.'));
    getHardwareProfile()
      .then(setHardware)
      .catch(() => setLoadError('Could not probe hardware.'));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await getSystemStats();
        if (cancelled) return;
        setStats(next);
        setSamples((prev) => {
          const grown = [...prev, { cpu: next.cpu_load_percent, ram: next.ram_used_percent }];
          return grown.length > MAX_SAMPLES ? grown.slice(grown.length - MAX_SAMPLES) : grown;
        });
      } catch {
        // Keep the last reading; the next tick retries.
      }
    };
    void poll();
    const timer = window.setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const level = healthLevel(stats);
  const levelStyle = LEVEL_STYLE[level];
  const temp = stats?.cpu_temp_celsius ?? null;
  const tempColor = temp !== null && temp >= 85 ? 'var(--red)' : 'var(--amber)';
  const diskUsedPct =
    stats?.disk_free_gb != null && stats?.disk_total_gb != null && stats.disk_total_gb > 0
      ? ((stats.disk_total_gb - stats.disk_free_gb) / stats.disk_total_gb) * 100
      : null;

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold leading-7 text-fg">System Health</h1>
          <p className="mt-1 text-[13px] leading-5 text-muted">
            Live CPU, memory, thermal and disk load.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface px-3 py-1 text-[12px] font-semibold leading-4 ${levelStyle.text}`}
        >
          <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: levelStyle.dot }} />
          {levelStyle.label}
        </span>
      </header>

      {loadError && (
        <p className="text-[13px] leading-5 text-red-text" role="alert">
          {loadError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded border border-border bg-surface-2 px-2 py-0.5 text-[12px] text-muted">
          {isNative ? 'Native' : 'Browser preview'}
        </span>
        {summary && (
          <span className="rounded border border-border bg-surface-2 px-2 py-0.5 font-mono text-[12px] text-muted tabular-nums">
            rev {summary.revision}
            {summary.is_dirty ? ' · unsaved' : ''}
          </span>
        )}
      </div>

      <section aria-label="Live system statistics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="CPU LOAD"
          icon={Cpu}
          tile="var(--tile-sky)"
          tint="var(--sky-text)"
          value={stats?.cpu_load_percent != null ? String(Math.round(stats.cpu_load_percent)) : '—'}
          unit={stats?.cpu_load_percent != null ? '%' : undefined}
          barPercent={stats?.cpu_load_percent ?? 0}
          barColor="var(--sky)"
          sublabel={stats ? `${stats.cpu_cores} cores` : 'Collecting…'}
        />
        <StatCard
          label="RAM USED"
          icon={Layers}
          tile="var(--tile-purple)"
          tint="var(--purple)"
          value={stats ? String(Math.round(stats.ram_used_percent)) : '—'}
          unit={stats ? '%' : undefined}
          barPercent={stats?.ram_used_percent ?? 0}
          barColor="var(--purple)"
          sublabel={stats && stats.ram_total_gb > 0 ? `${stats.ram_used_gb.toFixed(1)} / ${stats.ram_total_gb.toFixed(1)} GB` : 'Collecting…'}
        />
        <StatCard
          label="CPU TEMP"
          icon={Thermometer}
          tile="var(--tile-amber)"
          tint="var(--amber)"
          value={temp != null ? String(Math.round(temp)) : '—'}
          unit={temp != null ? '°C' : undefined}
          barPercent={temp != null ? Math.min(100, (temp / 100) * 100) : 0}
          barColor={tempColor}
          sublabel={temp == null ? 'Sensor unavailable' : temp >= 85 ? 'Hot — check cooling' : temp >= 75 ? 'Warm' : 'Within limits'}
        />
        <StatCard
          label="DISK FREE"
          icon={HardDrive}
          tile="var(--tile-pink)"
          tint="var(--pink)"
          value={stats?.disk_free_gb != null ? String(Math.round(stats.disk_free_gb)) : '—'}
          unit={stats?.disk_free_gb != null ? 'GB' : undefined}
          barPercent={diskUsedPct ?? 0}
          barColor="var(--pink)"
          sublabel={
            stats?.disk_free_gb != null && stats.disk_total_gb != null
              ? `of ${Math.round(stats.disk_total_gb)} GB · ${Math.round(diskUsedPct ?? 0)}% used`
              : 'Sensor unavailable'
          }
        />
        <StatCard
          label="GPU"
          icon={CircuitBoard}
          tile="var(--tile-primary)"
          tint="var(--primary-text)"
          value={stats ? (stats.gpu_detected ? 'Detected' : 'None') : '—'}
          barPercent={stats?.gpu_detected ? 100 : 0}
          barColor="var(--primary)"
          sublabel={stats?.gpu_description ?? (stats?.gpu_detected ? 'Hardware acceleration available' : 'CPU fallback')}
        />
        <StatCard
          label="INFERENCE"
          icon={Sparkles}
          tile="var(--tile-sky)"
          tint="var(--sky-text)"
          value={stats ? (stats.inference_ready ? 'Ready' : 'Offline') : '—'}
          barPercent={stats?.inference_ready ? 100 : 0}
          barColor="var(--sky)"
          sublabel={stats ? (stats.inference_ready ? 'Daemon connected' : 'Daemon not running') : 'Collecting…'}
        />
      </section>

      <section aria-label="Live telemetry" className="rounded-xl border border-border-strong bg-surface-2 p-4 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold leading-5 text-fg">Live telemetry</h2>
            <p className="mt-0.5 text-[12px] leading-4 text-muted">
              Continuous 1 Hz readings · last 15 min
            </p>
          </div>
          <div className="flex items-center gap-4 text-[12px] leading-4 text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-sky" />
              CPU load
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-purple" />
              Memory used
            </span>
          </div>
        </div>
        <div className="mt-3">
          <TelemetryChart samples={samples} />
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <article className="rounded-xl border border-border-strong bg-surface-2 p-4 shadow-card">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold leading-5 text-fg">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-border-strong"
              style={{ backgroundColor: 'var(--tile-primary)', color: 'var(--primary-text)' }}
            >
              <Activity className="h-3.5 w-3.5" />
            </span>
            Session
          </h2>
          <div className="mt-2">
            <Row label="Project" value={summary?.name ?? '—'} />
            <Row
              label="Tracks"
              value={summary ? plural(summary.track_count, 'track', 'tracks') : '—'}
            />
            <Row
              label="Clips"
              value={summary ? String(summary.clip_count) : '—'}
            />
            <Row
              label="Duration"
              value={summary ? `${summary.duration_secs.toFixed(1)}s` : '—'}
            />
            <Row label="Undo depth" value={summary ? String(summary.undo_steps) : '—'} />
          </div>
        </article>

        <article className="rounded-xl border border-border-strong bg-surface-2 p-4 shadow-card">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold leading-5 text-fg">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-border-strong"
              style={{ backgroundColor: 'var(--tile-sky)', color: 'var(--sky-text)' }}
            >
              <Cpu className="h-3.5 w-3.5" />
            </span>
            Engine
          </h2>
          <div className="mt-2">
            <Row
              label="Sample rate"
              value={summary ? `${(summary.sample_rate / 1000).toFixed(1)} kHz` : '—'}
            />
            <Row label="Bus" value="32-bit float" />
            <Row
              label="Host"
              value={stats ? `${stats.cpu_cores} cores` : hardware ? `${hardware.cpu_cores} cores` : '—'}
            />
            <Row
              label="Memory"
              value={
                stats && stats.ram_total_gb > 0
                  ? `${(stats.ram_total_gb - stats.ram_used_gb).toFixed(1)} / ${stats.ram_total_gb.toFixed(1)} GB free`
                  : hardware
                    ? `${hardware.available_ram_gb.toFixed(1)} / ${hardware.total_ram_gb.toFixed(1)} GB free`
                    : '—'
              }
            />
            <Row label="GPU" value={stats?.gpu_description ?? (stats ? (stats.gpu_detected ? 'Detected' : 'None detected') : '—')} />
            <Row label="Recommended tier" value={hardware?.recommended_tier ?? '—'} />
          </div>
        </article>

        <article className="rounded-xl border border-border-strong bg-surface-2 p-4 shadow-card">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold leading-5 text-fg">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-border-strong"
              style={{ backgroundColor: 'var(--tile-purple)', color: 'var(--purple)' }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
            </span>
            Automation
          </h2>
          <div className="mt-2">
            <Row label="MCP tools" value={String(MCP_TOOL_COUNT)} />
            <Row label="Socket" value={aiStatus?.enabled ? aiStatus.socket_path ?? 'bound' : 'inactive'} />
            <Row label="Permission tier" value={aiStatus?.tier ?? '—'} />
            <Row label="Trusted clients" value={aiStatus ? String(aiStatus.trusted_clients.length) : '—'} />
            <Row label="Commits" value={aiStatus ? String(aiStatus.commits) : '—'} />
            <Row
              label="Last commit"
              value={aiStatus?.last_commit_ms ? `${aiStatus.last_commit_ms} ms` : '—'}
            />
          </div>
          <p className="mt-3 text-[12px] leading-4 text-muted">
            {aiStatus?.last_status ?? 'AI control standby.'}
          </p>
        </article>
      </section>
    </div>
  );
}
