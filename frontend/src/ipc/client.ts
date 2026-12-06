/**
 * Audio Labs Pro - Tauri IPC Client
 *
 * Barrel over the domain modules (`session`, `transport`, `voice`, `effects`,
 * `timeline`) plus the runtime check. Split out of a single `client.ts` to stay
 * under the 1,500-line file guard; every previous `client` import path still
 * resolves through this file.
 */

export * from './session';
export * from './transport';
export * from './voice';
export * from './effects';
export * from './ai';
export * from './timeline';
export { isTauriEnvironment } from './session';
