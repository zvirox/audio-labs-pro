import { useEffect, useState } from 'react';
import { Activity, Cpu, ShieldCheck } from 'lucide-react';

import {
  getAiStatus,
  getHardwareProfile,
  getProjectSummary,
} from '../ipc/client';
import type {
  AiControlStatus,
  HardwareProfile,
  ProjectSummary,
} from '../ipc/types';

interface SystemHealthWorkspaceProps {
  isNative: boolean;
}

/** MCP tool surface size, kept in sync with the `alp-mcp` count assertion. */
const MCP_TOOL_COUNT = 88;

function plural(count: number, singular: string, pluralForm: string) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
      <span className="text-[12px] text-muted">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-[13px] text-fg">
        {value}
      </span>
    </div>
  );
}

export function SystemHealthWorkspace({ isNative }: SystemHealthWorkspaceProps) {
  const [summary, setSummary] = useState<ProjectSummary | null>(null);
  const [aiStatus, setAiStatus] = useState<AiControlStatus | null>(null);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);

  useEffect(() => {
    getProjectSummary().then(setSummary).catch(() => {});
    getAiStatus().then(setAiStatus).catch(() => {});
    getHardwareProfile().then(setHardware).catch(() => {});
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 p-6">
      <header>
        <h1 className="text-[20px] font-semibold leading-7 text-fg">System Health</h1>
        <p className="mt-1 text-[13px] text-muted">
          Live engine, automation and host status.
        </p>
      </header>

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

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <article className="rounded-lg border border-border bg-surface p-4">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
            <Activity aria-hidden="true" className="h-4 w-4 text-primary-text" />
            Session
          </h2>
          <div className="mt-3">
            <Row label="Project" value={summary?.name ?? 'Demo'} />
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

        <article className="rounded-lg border border-border bg-surface p-4">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
            <Cpu aria-hidden="true" className="h-4 w-4 text-sky" />
            Engine
          </h2>
          <div className="mt-3">
            <Row
              label="Sample rate"
              value={summary ? `${(summary.sample_rate / 1000).toFixed(1)} kHz` : '48.0 kHz'}
            />
            <Row label="Bus" value="32-bit float" />
            <Row
              label="Host"
              value={hardware ? `${hardware.cpu_cores} cores` : '—'}
            />
            <Row
              label="Memory"
              value={
                hardware
                  ? `${hardware.available_ram_gb.toFixed(1)} / ${hardware.total_ram_gb.toFixed(1)} GB free`
                  : '—'
              }
            />
            <Row label="GPU" value={hardware?.gpu_description ?? (hardware?.gpu_detected ? 'Detected' : 'None detected')} />
          </div>
        </article>

        <article className="rounded-lg border border-border bg-surface p-4">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
            <ShieldCheck aria-hidden="true" className="h-4 w-4 text-purple" />
            Automation
          </h2>
          <div className="mt-3">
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
          <p className="mt-3 text-[12px] text-muted">
            {aiStatus?.last_status ?? 'AI control standby.'}
          </p>
        </article>
      </section>
    </div>
  );
}