# Architecture
src/server.cjs owns the loopback host and sequential queue; src/store.cjs validates and persists state; src/engine.cjs is the ACE-Step adapter (ready, submit, status, audio, stop). web/ contains the independent interface. desktop.cjs wraps the same host and interface using Electron with sandbox and no Node renderer integration. Engine start is lazy. Jobs keep immutable parameter snapshots; partial jobs are marked interrupted on restart. Audio is accessible only via a known successful job ID. An external engine is never stopped by the host. Replaceable adapters allow deterministic integration tests. Host and UI communicate via same-origin JSON and audio routes. Current JSON storage is intended for one local host; database migration and concurrency revisioning remain future work.

Songwriter (`src/songwriter.cjs`) delegates to ACE-Step or Ollama; host serializes generation and songwriting. Export (`src/export.cjs`) uses FFmpeg with explicit codec mapping. Neither changes existing source audio.


## exp.6 — Library management
Song rows and inspector offer remove/restore and explicitly confirmed permanent deletion. Removed entries retain audio and metadata. The server rejects active jobs, active exports, duplicate IDs, links and unsafe managed paths. Staged deletion allows rollback on ordinary persistence errors; unreferenced staged files after a crash remain for manual recovery. Bulk selection/import and Windows/browser verification remain pending.

Batch operations use `POST /api/library/batch` with `ids`, `action`, `preview`, and `confirm`. The library module validates every selection before execution, rechecks each eligible track, and returns individual outcomes. Batches are intentionally partial-success rather than atomic.

## Workspace module

`src/workspace.cjs` owns collection and preset mutations and deterministic lyrics preparation; `src/server.cjs` exposes local JSON routes. Collections reference track IDs without copying audio.
