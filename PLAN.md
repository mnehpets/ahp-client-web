# AHP Web Client — Plan

## Goal

A browser client that drives coding harnesses (Claude, opencode, pi, …) through the
[Agent Host Protocol](https://github.com/microsoft/agent-host-protocol) (AHP).
The client is a thin, replaceable UI over an AHP host — the host owns all session
truth; the client owns presentation state only.

## Stack

- **pnpm** as the package manager
- **Vite** + **Vue 3** (composition API, `<script setup>`)
- **flowbite-vue** for UI components

## Architecture (one line)

Browser (Vue) ⇄ AHP over WebSocket ⇄ AHP host ⇄ harness backends.

- **Host** owns authoritative state: sessions, chats, turns, tool calls, approvals.
- **Client** keeps a local view of that state, rebuilt via snapshots + ordered action
  envelopes (`serverSeq`), with optimistic apply → reconcile on echo.

## Phases

### Phase 1 — Skeleton (current)

- Single Vite + Vue app scaffolded with pnpm (`app/` layout kept in mind if a
  monorepo is ever needed, but no workspace config for now).
- Connection screen: host URL, `initialize` version negotiation, capabilities display.
- Subscribe to `ahp-root://`; render agent/model catalogue from `RootState.agents`.

### Phase 2 — Sessions

- `listSessions` + live sync via `root/sessionAdded` / `root/sessionRemoved` /
  `root/sessionSummaryChanged`.
- Session list with status bitset badges (Idle / InProgress / InputNeeded / Error,
  IsRead / IsArchived).
- `createSession` / `disposeSession`; session channel view (lifecycle, chats catalog,
  `inputNeeded` roll-up).

### Phase 3 — Chat & turns

- Subscribe to chat channels; render `ChatState` (turns, activeTurn, responseParts).
- Streaming: `chat/delta`, `chat/reasoning`, `chat/responsePart`.
- Send flow: draft sync (`chat/draftChanged`), `chat/turnStarted`, steering & queued
  messages, `chat/turnCancelled`, error + `chat/turnResume`.
- History pagination: `view.turns` tail + `fetchTurns` / `turnsNextCursor`.

### Phase 4 — Approvals, input requests, settings

- Tool call lifecycle UI: `pending-confirmation` → approve/deny (incl. `options`,
  `editedToolInput`), `running`, `pending-result-confirmation`, `cancelled`.
- Elicitation: structured input requests, `chat/inputAnswerChanged` / `chat/inputCompleted`.
- Model/agent pickers: `ModelSelection` + `configSchema` forms; per-message
  `model` / `agent` selection; customization toggles.

## Non-goals (for now)

- Hosting agent backends ourselves (use `pi-ahp`, `ahpd`, VS Code host, …).
- Terminal channel, automations, telemetry channel.
- Persistence beyond localStorage (host owns durability).
- Rich content: attachments (simple / embeddedResource / resource), the
  `completions` `@`-mention picker, `contentRef` fetch pipeline and
  changeset/diff viewers — candidates for a future phase.

## Open questions

- Which host(s) to target first for testing (`pi-ahp` vs `ahpd`).
- Auth flow requirements (RFC 9728/6750) — needed for remote hosts?
- State container choice for Vue reactivity (manual store vs pinia over reducers).
