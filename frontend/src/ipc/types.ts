/**
 * Audio Labs Pro - Tauri IPC Type Contract
 *
 * Generated and synchronized with alp_session and alp_api models.
 * Used for typed communication between React frontend and alp-desktop.
 */

export interface ProjectSummary {
  id: string;
  name: string;
  revision: number;
  sample_rate: number;
  duration_secs: number;
  track_count: number;
  clip_count: number;
  undo_steps: number;
  redo_steps: number;
  is_dirty: boolean;
}

/** A saved project offered by the backend recent-projects list. */
/** Result of a timeline export render. */
export interface ExportTimelineReport {
  path: string;
  format: string;
  frames: number;
  duration_secs: number;
  sample_rate: number;
}

/** Backend preview-player snapshot (single-file playback, not the project). */
export interface PreviewState {
  loaded: boolean;
  path: string | null;
  name: string | null;
  playing: boolean;
  position_secs: number;
  duration_secs: number;
  sample_rate: number;
  channels: number;
  volume: number;
  peak_l: number;
  peak_r: number;
}

/** Live recording snapshot: transport state plus input meters. */
export interface RecordingState {
  recording: boolean;
  path: string | null;
  name: string | null;
  elapsed_secs: number;
  peak: number;
  rms: number;
  sample_rate: number;
  channels: number;
  input_frames: number;
}

/** Outcome of a finished (or crash-recovered) recording. */
export interface RecordingReport {
  path: string;
  name: string;
  frames: number;
  sample_rate: number;
  channels: number;
  duration_secs: number;
  dropped: number;
  recovered: boolean;
}

/** One recorded take file in the project captures directory. */
export interface CaptureFile {
  name: string;
  path: string;
  duration_secs: number;
  sample_rate: number;
  channels: number;
  modified_unix: number;
}

/** A persisted rendered take from the takes library. */
export interface TakeFile {
  name: string;
  path: string;
  duration_secs: number;
  sample_rate: number;
  modified_unix: number;
}

export interface RecentProject {
  path: string;
  name: string;
  modified_unix: number;
}

export interface TrackSummary {
  id: string;
  name: string;
  index: number;
  gain: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  armed: boolean;
  clip_count: number;
}

export interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DockSide = 'left' | 'right';

export type PanelKind =
  | 'mixer'
  | 'transport'
  | 'timeline'
  | 'inspector'
  | 'media_bin'
  | 'voice_lab'
  | 'effects'
  | 'models'
  | 'export_queue'
  | 'ai_activity';

export interface PanelState {
  kind: PanelKind;
  rect: PanelRect;
  z: number;
  collapsed: boolean;
  docked: DockSide | null;
  open: boolean;
}

export interface WorkspaceState {
  version: number;
  theme: string;
  reduce_motion: boolean;
  glass: string;
  panels: PanelState[];
  approved_ai_clients?: string[];
  first_run_completed: boolean;
}

export interface DisplayReport {
  session: string;
  desktop: string;
  handle: string;
  detail: string;
}

export interface SessionRevisionPayload {
  revision: number;
  is_dirty: boolean;
  reason: string;
}

export interface IpcError {
  code: string;
  message: string;
}

export interface MeterFrame {
  peak_l: number;
  peak_r: number;
  rms_l: number;
  rms_r: number;
  position_secs: number;
  anchor_timestamp_ms: number;
  playing: boolean;
  duration_secs: number;
}

export interface TransportState {
  playing: boolean;
  position_secs: number;
  position_frames: number;
  duration_secs: number;
  sample_rate: number;
  loop_enabled: boolean;
  loop_start_secs: number;
  loop_end_secs: number;
  volume: number;
  master_peak_l: number;
  master_peak_r: number;
  master_rms_l: number;
  master_rms_r: number;
  anchor_timestamp_ms: number;
}

export interface PeakLevelDto {
  bucket_samples: number;
  pairs: [number, number][];
}

export interface WaveformPeaksDto {
  sample_rate: number;
  frames: number;
  duration_secs: number;
  levels: PeakLevelDto[];
}

export interface AudioDevice {
  name: string;
  is_default: boolean;
  direction: 'input' | 'output';
  channels: number;
  sample_rate: number;
  sample_format: string;
}

export interface ModelItem {
  id: string;
  name: string;
  kind: 'tts_light' | 'tts_medium' | 'stt' | 'cloning' | 'stem_separation';
  size_mb: number;
  status: 'installed' | 'verified' | 'downloading' | 'not_installed' | 'corrupt';
  progress?: number;
  license: string;
  spdx: string;
  description: string;
  is_builtin: boolean;
  license_accepted: boolean;
  license_terms: string;
}

/** Progress event for a running model download. */
export interface ModelDownloadProgress {
  model_id: string;
  file_index: number;
  file_count: number;
  file_name: string;
  file_done: number;
  file_total: number;
  overall_done: number;
  overall_total: number;
}

/** Completion event for a model download. */
export interface ModelDownloadComplete {
  model_id: string;
  ok: boolean;
  error: string | null;
  bytes_downloaded: number;
}

/** Model storage location and free space. */
export interface ModelStorageInfo {
  path: string;
  free_gb: number | null;
  total_gb: number | null;
}

export interface ConsentRecord {
  speaker_name: string;
  attested_by: string;
  timestamp: number;
  statement: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  language: string;
  tags: string[];
  kind: 'acoustic' | 'prebuilt' | 'cloned';
  is_builtin: boolean;
  speed: number;
  pitch: number;
  energy: number;
  emotion: string;
  consent?: ConsentRecord;
}

export interface EffectStage {
  id: string;
  name: string;
  category: string;
  enabled: boolean;
  params: Record<string, number>;
}

export interface BiquadBandDto {
  filter_type: string;
  frequency_hz: number;
  q: number;
  gain_db: number;
  enabled: boolean;
}

export interface BiquadResponseDto {
  frequencies_hz: number[];
  magnitude_db: number[];
  phase_deg: number[];
}

export interface DiscoveredPlugin {
  id: string;
  name: string;
  vendor: string;
  format: 'CLAP' | 'LV2' | 'VST3';
  category: string;
  path?: string;
}

export interface HardwareProfile {
  total_ram_gb: number;
  available_ram_gb: number;
  cpu_cores: number;
  gpu_detected: boolean;
  gpu_description: string | null;
  recommended_tier: string;
}

/** Live host snapshot from `get_system_stats`; nulls mean "sensor unavailable". */
export interface SystemStats {
  cpu_load_percent: number | null;
  ram_used_percent: number;
  ram_used_gb: number;
  ram_total_gb: number;
  cpu_cores: number;
  cpu_temp_celsius: number | null;
  disk_free_gb: number | null;
  disk_total_gb: number | null;
  gpu_detected: boolean;
  gpu_description: string | null;
  inference_ready: boolean;
}

export interface DesktopTtsReport {
  path: string;
  duration_secs: number;
  sample_rate: number;
  engine: string;
  voice_id: string;
}

export interface LexiconRule {
  word: string;
  replacement: string;
}

export interface LexiconPreview {
  output_text: string;
  tokens: string[];
}

export interface SpectralRepairRequestDto {
  input_path: string;
  output_path: string;
  mode: 'notch' | 'harmonic';
  center_hz: number;
  fundamental_hz: number;
  harmonics: number;
  bandwidth_q: number;
  reduction_db: number;
}

export interface SpectralRepairReport {
  path: string;
  mode: string;
  frames: number;
  sample_rate: number;
}

export interface TimeStretchRequestDto {
  input_path: string;
  output_path: string;
  ratio: number;
}

export interface TimeStretchReport {
  path: string;
  ratio: number;
  duration_secs: number;
}

export interface PitchShiftRequestDto {
  input_path: string;
  output_path: string;
  semitones: number;
}

export interface PitchShiftReport {
  path: string;
  semitones: number;
  duration_secs: number;
}

export interface FileLoudnessReport {
  path: string;
  integrated_lufs: number;
  peak_dbfs: number;
  true_peak_dbfs: number;
  duration_secs: number;
  sample_rate: number;
  channels: number;
}

export interface TranscriptionWordReport {
  word: string;
  start_secs: number;
  end_secs: number;
  confidence: number;
}

export interface TranscriptionSegmentReport {
  start_secs: number;
  end_secs: number;
  text: string;
  words: TranscriptionWordReport[];
}

export interface TranscriptionReport {
  path: string;
  text: string;
  duration_secs: number;
  segments: TranscriptionSegmentReport[];
  engine: string;
}

export interface TranscriptWord {
  word: string;
  start_secs: number;
  end_secs: number;
  confidence: number;
  speaker: string;
}

export interface StoryLine {
  id: string;
  speaker: string;
  text: string;
  status: 'pending' | 'rendering' | 'ready' | 'failed';
  take_duration?: number;
}

export interface StoryScript {
  id: string;
  title: string;
  chapter: number;
  lines: StoryLine[];
}

export interface AcxChapterFileDto {
  title: string;
  audio_path: string;
}

export interface AcxChapterQa {
  title: string;
  rms_dbfs: number;
  true_peak_dbfs: number;
  noise_floor_dbfs: number;
  compliant: boolean;
  failures: string[];
}

export interface AcxQaReport {
  chapters: AcxChapterQa[];
  compliant_count: number;
  total_count: number;
  all_compliant: boolean;
}

export interface M4bChapterDto {
  title: string;
  start_secs: number;
  duration_secs: number;
}

export interface M4bMetadataDto {
  title: string;
  narrator: string;
  series: string;
  series_number: number | null;
  comment: string;
}

export interface M4bExportRequestDto {
  output_path: string;
  master_audio_path: string;
  chapters: M4bChapterDto[];
  cover_path: string | null;
  metadata: M4bMetadataDto;
}

export interface M4bExportReport {
  path: string;
  frames: number;
  duration_secs: number;
  bitrate: number;
  chapter_count: number;
  has_cover: boolean;
}

export interface StemSeparationRequestDto {
  audio_path: string;
  output_dir: string;
}

export interface StemFileDto {
  name: string;
  path: string;
}

export interface StemSeparationReport {
  stems: StemFileDto[];
  sample_rate: number;
}

export interface RateFitRequestDto {
  audio_path: string;
  target_duration_secs: number;
  output_path: string;
}

export interface FitPlanDto {
  current_duration_secs: number;
  target_duration_secs: number;
  recommended_speed: number;
  stretch_ratio: number;
  uses_wsola: boolean;
  within_tts_range: boolean;
}

export interface RateFitReport {
  path: string;
  duration_secs: number;
  plan: FitPlanDto;
}

export interface VideoRemuxRequestDto {
  video_path: string;
  audio_path: string | null;
  output_path: string;
  subtitle_path: string | null;
}

export interface RemuxReport {
  output_path: string;
  duration_secs: number | null;
  video_stream_copied: boolean;
  audio_codec: string;
}

export interface MacroStepDto {
  effect_id: string;
  params: Record<string, number>;
}

export interface MacroRequestDto {
  input_dir: string;
  output_dir: string;
  pattern?: string | null;
  overwrite?: boolean;
  steps: MacroStepDto[];
}

export interface MacroFileResultDto {
  input: string;
  output: string;
  ok: boolean;
  error: string | null;
}

export interface MacroReportDto {
  processed: number;
  succeeded: number;
  failed: number;
  files: MacroFileResultDto[];
  cancelled: boolean;
}

export interface MacroJobReportDto {
  job_id: string;
  report: MacroReportDto;
}

export type PermissionTier = 'observe' | 'edit' | 'export';

export interface AiControlStatus {
  enabled: boolean;
  socket_path: string | null;
  token: string | null;
  tier: PermissionTier;
  trusted_clients: string[];
  pending_clients: string[];
  commits: number;
  last_commit_ms: number | null;
  max_commit_ms: number;
  last_status: string;
}

export interface AiActivityEntry {
  timestamp: string;
  client_id: string;
  operation: string;
  outcome: string;
  queue_to_commit_ms: number | null;
  committed: boolean;
}

export interface AiApprovalRequest {
  clientId: string;
}

export interface SpectrogramData {
  sample_rate: number;
  duration_sec: number;
  num_frames: number;
  num_bins: number;
  freq_bins_hz: number[];
  time_stamps_sec: number[];
  matrix: number[];
  min_db: number;
  max_db: number;
}

export * from '../timeline/types';
