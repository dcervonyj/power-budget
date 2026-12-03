/**
 * State of the worker embedded in the API process (START_WORKER=true), read by the readiness
 * check (OPS-001). Process-wide: the worker is a second Nest context in the same process.
 * - `disabled`: this process runs no worker (a standalone worker serves the queues).
 * - `starting`: the worker context is booting.
 * - `running`: booted; `probe` says whether every queue worker is still running.
 * - `failed`: the boot threw.
 */
export type EmbeddedWorkerState =
  | { readonly status: 'disabled' }
  | { readonly status: 'starting' }
  | { readonly status: 'failed' }
  | { readonly status: 'running'; readonly probe: () => boolean };

const current: { state: EmbeddedWorkerState } = { state: { status: 'disabled' } };

export function embeddedWorkerState(): EmbeddedWorkerState {
  return current.state;
}

export function setEmbeddedWorkerState(state: EmbeddedWorkerState): void {
  current.state = state;
}
