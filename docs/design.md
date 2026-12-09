# AHP Web Client — Design

Design notes for a browser client speaking the
[Agent Host Protocol](https://microsoft.github.io/agent-host-protocol/). This document
will grow as implementation decisions are made; keep statements spec-grounded and
cite the spec page where a behavior comes from.

## 0. Architecture at a glance

The architecture is built around AHP: the protocol's channel model dictates the app's
structure, not the other way around.

The app in one sentence: **four state object types, each attached to a channel; the
protocol layer keeps them updated, and everything else is UI views over them.**

- The protocol layer subscribes to channels (`ahp-root://`, `ahp-session:/…`,
  `ahp-chat:/…`, `ahp-changeset:/…`). Each channel has one local state object
  (`RootState`, `SessionState`, `ChatState`, `ChangesetState`), built from a snapshot
  and kept current by applying incoming actions through the protocol's reducers.
- The app layer is views over that state plus actions dispatched back
  (send a message, approve a tool call, toggle a customization). Nothing else holds
  meaningful state — the host owns the truth; the browser owns only the view.
- The small exceptions: the session list (an RPC result synced by root
  notifications), the connection status, and UI-only bits (selection, theme).

```
WebSocket ⇄ protocol layer (reducers per channel) ⇄ composables ⇄ Vue components
```

If a new feature seems to need local state beyond these objects, suspect we are
duplicating something the host already owns.

## 1. Roles and ownership

AHP defines three concerns: the **host** (standalone sessions server), **clients**
(synchronized viewers/drivers), and **agent backends** behind the host. We build a client.

| Concern | Owner | Notes |
| --- | --- | --- |
| Authoritative session/chat state | Host | Immutable state trees, mutated only by actions through pure reducers |
| Total ordering (`serverSeq`) | Host | One ordered envelope stream per channel, broadcast to subscribers |
| Durability, history retention | Host | Turns retained on the chat channel; client re-fetches on refresh |
| Harness integration (Claude, opencode, pi) | Existing AHP hosts | e.g. `pi-ahp`, `ahpd`, VS Code agent host |
| Client's local view of state | Web client | Snapshot + replayed actions → same reducers as host |
| Optimistic local actions | Client | Write-ahead dispatch with `clientSeq`; reconciled on the echoed envelope |
| UI-only state (selection, drafts UI, scroll, theme) | Web client | localStorage/local state only |

Key rule: the browser never becomes a source of truth. Refresh = reconnect →
snapshot → resume applying envelopes.

## 2. Channel model (what we subscribe to)

Channels are URI-identified subscribable resources; every message carries a top-level
`channel` URI for routing. The ones this client cares about:

| Channel | URI | State | Client usage |
| --- | --- | --- | --- |
| Root | `ahp-root://` | `RootState` (agents + models, config) | Agent/model pickers; capabilities |
| Session | `ahp-session:/<uuid>` | `SessionState` (lifecycle, chats catalog, customizations, `inputNeeded`, config) | Session detail, status, settings |
| Chat | `ahp-chat:/<cid>` | `ChatState` (turns, activeTurn, tool calls, pending messages, draft) | Conversation view |
| Changeset | `ahp-changeset:/<id>` | `ChangesetState` | File-diff views (later) |

Session list is **not** state: fetched via `listSessions`, kept in sync with
`root/sessionAdded` / `root/sessionRemoved` / `root/sessionSummaryChanged`
(notifications are ephemeral — re-fetch on reconnect).

## 3. State management strategy

The AHP TypeScript client ships the protocol types, reducers, and reconciliation.
Design around it, not over it:

```
WebSocket ⇄ AHP client lib ⇄ per-channel reducer ⇄ Vue reactivity ⇄ components
```

- Each subscribed channel gets one reducer state object holding the last-reduced
  `RootState | SessionState | ChatState` plus subscription metadata.
- Actions flow: server envelope → apply protocol reducer → state update →
  reactive consumers (`computed` selectors per component).
- Client-originated actions are write-ahead dispatches (`dispatchAction`, tagged
  `clientSeq`); the echoed envelope is the single application point, so replay
  stays idempotent. `origin.clientSeq` reconciles our own echoes (pending-send
  indicator), and an echo with `rejectionReason` means the action never landed
  in server state — nothing to roll back, surface it instead.
- Vue binding: expose the per-channel state via composables
  (`useRootChannel()`, `useSession(uri)`, `useChat(uri)`); convert to shallow refs,
  never deep-proxy large state trees (turns can be big).
- Snapshot + `fromSeq` replay covers reconnect gaps.

Decision: plain state, **instance-scoped** — no pinia, no module-level
singletons. `createConnectionStore()` (`app/src/ahp/connection.ts`) builds one
store per connection; the app root provides it (`provideConnection`) and
composables (`useConnection`, `useRootChannel`) inject it. An embedding host
can mount several stores, each with its own scope and lifecycle.

Session state follows the same pattern in two pieces. The session catalogue is
an imperative cache rather than state-tree state (the list can be arbitrarily
large), kept live by the `root/session*` events — which are protocol
notifications, **not** action envelopes. Each subscribed session channel gets
its own projection: snapshot → `sessionReducer` replay, idempotent by
`serverSeq`, released when the view goes away.

## 4. Message flows

### Session list & status

- `listSessions` on connect; maintain cache keyed by `resource`.
- Apply the three root notifications; treat `SessionSummary.status` as a bitset
  (`Idle=1, Error=2, InProgress=8, InputNeeded=24, IsRead=32, IsArchived=64`);
  always bitwise checks — `InputNeeded` implies `InProgress`.
- `SessionState.inputNeeded` gives the "why is it blocked" roll-up (chat input,
  tool confirmation, tool client execution, tool auth) without subscribing to chats.
  Note `session/inputNeededSet` / `inputNeededRemoved` also drive the activity
  bits of `status` inside `sessionReducer`; title/activity/status mirrors on the
  catalogue arrive separately as `root/sessionSummaryChanged`.

### Conversation

- Turn history: `turns` is a tail window; `turnsNextCursor` presence means older
  turns exist. The `view.turns` subscribe option is advisory only. `fetchTurns`
  returns an **empty** result — the host dispatches an ordered `chat/turnsLoaded`
  envelope (oldest-first, deduped by turn id, prepended) before it replies.
- Streaming: `chat/responsePart` creates parts, `chat/delta` appends markdown,
  `chat/reasoning` appends reasoning — deltas append to a **pre-existing** part
  matched by id, so the empty part always arrives first. `chat/responsePart`
  silently drops error parts by design: errors arrive via `chat/error`, which
  appends the error part and finalizes the turn atomically.
- The chat's `status` activity bits are reducer-derived, not producer-set:
  `Error` is sticky after a failed turn; `InputNeeded` whenever a blocking tool
  call (`pending-confirmation` / `pending-result-confirmation` / `auth-required`)
  or an open input request exists; else `InProgress` with `activeTurn`, else
  `Idle`.
- Sending: user composes `Message` (text, attachments, `model`/`agent` selection) →
  `chat/turnStarted` (only `MessageKind.User` messages may be client-sent);
  mid-turn extras go via steering (`chat/pendingMessageSet`, kind `steering`) or
  queue (kind `queued` — auto-started as a new turn when the current one ends).
  Unsent composer state syncs as `chat/draftChanged`, debounced.
- Interruption: `chat/turnCancelled` (requires a `duration`). Errors: turn ends
  `error`; `chat/turnResume` only acts when the latest turn ended in `error` with
  a final `ErrorResponsePart.resumable` — it pops that turn back into
  `activeTurn`.

### Tool calls & approvals

Render the spec's status machine:
`streaming → pending-confirmation → running → (auth-required) → pending-result-confirmation → completed | cancelled`.

- `pending-confirmation`: binary approve/deny via `chat/toolCallConfirmed`; render
  server-provided `options` when present (each carries `kind: approve|deny` —
  clicking one sends its `selectedOptionId`); allow `editedToolInput` when
  `editable` (inline string input only — referenced `ContentRef` input is
  replaced host-side and must not be cached).
- `pending-result-confirmation`: `chat/toolCallResultConfirmed` (approve →
  completed; reject → `cancelled` with `result-denied`).
- Approvals are dispatched with `confirmed: 'user-action'`; denials with
  `reason: 'denied'`. Only the **active** turn accepts these — the reducer
  ignores tool-call actions targeting completed turns, so history renders
  read-only.
- `interactivity: 'read-only'` only disables *sending messages*: confirmations,
  result confirmations and input requests on the live turn stay answerable (tool-
  spawned subagent chats block on them). `hidden` chats offer neither.
- Unrecognized client-tool call → `chat/toolCallConfirmed { approved: false, reason: 'denied' }`.

### Input requests (elicitation)

- Live `InputRequestResponsePart` in the active turn; answers via
  `chat/inputAnswerChanged` (debounced drafts; `answer: undefined` clears) then
  `chat/inputCompleted` (`accept`/`decline`/`cancel` + final answers keyed by
  question id). Completion rewrites the part in place — `response` marks it
  closed and the transcript keeps the whole exchange.
- Question kinds: text/number/integer/boolean/single-select/multi-select;
  `required` questions gate Accept. Answer values are typed
  (`text|number|boolean|selected|selected-many`), so the form resolves option
  labels from the question's `options`.
- Session-level mirror in `inputNeeded` lets a session-list-only client answer too
  (dispatch to the chat URI without subscribing).

## 5. Settings: harnesses, models, customizations

- **Terminology** — the spec calls each harness an "agent" (`AgentInfo` in
  `RootState.agents`: the thing sessions are created with — Claude Code, pi, …).
  A **custom agent** (`AgentCustomization` → `Message.agent` / `AgentSelection`)
  is a *mode* of a harness (plan / ask / execute / design, …): a markdown
  persona selected per message, resolved via the session's customization tree.
  This UI says **harness** for the former and reserves **agent** for the latter.
- **A session is permanently bound to its harness.** `createSession` picks the
  `AgentInfo` by `provider`, and `provider` is an identity field — `resource`,
  `provider`, `createdAt` never change (summary updates must omit them). There
  is no migration command; switching harnesses means dispose + create. Mutable
  afterwards: working directories, per-message `model` / `agent`.
- **Working directory** is chosen when the session is created
  (`createSession.workingDirectories`; omitted, the host picks). The picker
  browses the host with `resourceList`, starting at
  `InitializeResult.defaultDirectory`, and also accepts a typed path. The client
  sends one directory.
- **Workspace trust is a workaround, not part of the spec.** AHP has no
  workspace trust and doesn't say who owns host settings or whether they survive
  a restart. This client follows VS Code's convention, a host-wide
  `workspaceTrust` setting listing trusted folders, and only when the host
  publishes that setting. The host is the only store; the client keeps no copy.
  Not yet checked: whether ahpd keeps the setting across a restart (VS Code's
  host deliberately doesn't, and expects the client to supply it).
- **Custom agents: harness-scoped menu, per-message pick.** `AgentCustomization`
  entries are children of the harness's containers (bundled plugins, watched
  directories), propagated into `SessionState.customizations` at creation — an
  `AgentSelection.uri` must resolve there, so the menu is harness-bound (but
  live: watched directories contribute new children, toggles flip). The pick
  itself is a plain `Message.agent` field: no chat- or session-level agent
  state exists, so it may change every turn (or drop back to the provider
  default) — historic messages record what they used for edit-and-resend.
- **Catalogue** from `RootState.agents` → `AgentInfo { provider, displayName, models[] }`.
- **Model config**: `SessionModelInfo.configSchema` is a form schema (object with
  properties, enums, labels); render as a generated form, submit values in
  `ModelSelection.config` on each message. Values are **JSON primitives only** —
  schema fields of type array/object cannot ride on `ModelSelection.config` and
  are shown as non-editable. Switching models resets config (it is model-specific).
- **Selection is per message**: `Message.model` / `Message.agent`; historic turns
  record what they used (for edit-and-resend). Prefill comes from the host's own
  state — the draft first (it *is* the composer), else the newest message that
  recorded a selection — so no per-chat client store exists.
- **Agent picks may pin the model**: `AgentCustomization.model` wins over the
  model select (which shows the pin, disabled) and `model` is omitted from the
  message. Agents with `disableUserInvocation` are hidden from the picker.
- **Customizations** (`SessionState.customizations`): render plugins/directories
  and children (agents, skills, prompts, rules, hooks, MCP servers); toggle via
  `session/customizationToggled` carrying the **complete** enablement array
  (session/workspace/global, descending specificity). The array **replaces** all
  prior decisions for that entry — a session-scope toggle must resend the
  workspace/global decisions it wants to preserve (`toggledEnablement` in
  `app/src/ahp/session.ts`). Plain children carry a single `enabled` flag
  (absent = on); plugins/MCP servers carry `enablement` (effective =
  most-specific decision).
- Optionally register browser-provided tools via `session/activeClientSet`
  (makes the web client an active client; also required to publish plugins).

## 6. Resources, artifacts, attachments

- No first-class "artifact" type; artifacts = resources + `contentRef` response parts.
- Large content rule: state holds only references (`{ uri, sizeHint, contentType, nonce }`),
  fetched on demand with `resourceRead`. Design a client-side resource cache keyed by
  URI+nonce; never inline blobs into channel state.
- Attachments on `Message`:
  - `simple` — opaque, producer supplies representation.
  - `embeddedResource` — small base64 (pasted images) — inline into message UI directly.
  - `resource` — URI (+ optional `selection`), resolve via `resourceRead` when rendered.
- Composer: `completions` command (trigger chars from
  `InitializeResult.completionTriggerCharacters`) for `@`-mention attachment picker;
  attachments may anchor to text via `range`.

## 7. UI layout (initial sketch)

- Left: session list (title + activity subtitle; a single attention dot at
  the far right — amber needs-input, red error, green new-since-read; nothing
  when all clear, dimmed when archived).
- Center: chat transcript (turns as cards; user message as a tinted bubble,
  streaming markdown; tool call cards inline with approval affordances;
  input-request forms inline). Session details (meta, inputNeeded, dispose)
  open in a modal from an icon button in the chat header — occasional
  reference info stays in the session's own scope instead of a side panel.
- Host info (capabilities, workspace trust list, harness catalogue): a modal
  dialog opened from a quiet header button — rarely needed reference detail,
  deliberately absent from the workspace (most users never open it).
- Input panel (`Composer.vue`, shared by new and ongoing sessions): message box,
  then one row below it. Left: harness, working directory and trust (editable
  while the session is new, read-only labels afterwards), then model and agent
  selectors. Right: the action buttons (Send; Queue / Steer / Cancel during a
  turn). There is no attachment button yet.
- flowbite-vue components: cards, badges, buttons, modals, and `FwbSelect` for
  the option pickers (sized down with a `class`).

## 8. Error handling & reconnection

- **Provenance on every error**: the UI labels each failure with where it was
  observed — `internal` (this client: validation, client-side timeouts),
  `host` (AHP RPC errors, transport failures, rejected dispatches), or
  `harness` (messages tunneled through AHP state: turn error parts,
  tool-call errors, `creationError`). See `app/src/ahp/errors.ts`.
- A `host` message may still quote a failure from behind the host — e.g. an
  `AuthRequired` (`-32007`) whose text is the harness's own ("Authentication
  is required to use Claude", reached via ACP). The origin names the layer
  observed; `codeName`/`errorType` name the class. Tool-result errors are
  `{ message, code }`, turn/creation errors are `ErrorInfo` (`errorType`).
- All commands are JSON-RPC 2.0; map error codes to user-visible toasts; use spec
  application error codes where available (e.g. `SessionAlreadyExists` `-32003`).
- Reconnect: use the `reconnect` command with previous subscriptions; re-fetch the
  session list (notifications are not replayed); resume per-channel snapshots.
- Rejected client actions arrive as echoes with `rejectionReason` — surface inline,
  and roll back the optimistic copy.

## 9. Browser constraints

- **No custom headers on WebSocket** — auth tokens must go in-band via the protocol's
  `authenticate` command (not an `Authorization` header).
- **Mixed content** — an HTTPS-served app can only open `wss://`; non-localhost hosts
  need TLS or a reverse proxy (`ws://localhost` is exempted by browsers).
- **Connections die silently** (sleep, backgrounded tabs) and no WS ping API exists —
  use app-level `ping`, design around `reconnect` being routine.

## 10. Testing strategy

- Unit-test state/reducer integration against recorded AHP traffic (JSONL) rather than a
  live host where possible (see `ahp-inspector` for the JSONL format).
- Storybook-style fixtures for transcript rendering: long turns, tool calls in every
  lifecycle state, attachments of each variant.
- Manual matrix against at least two hosts (different capability sets) to catch
  capability gating bugs.

## 11. Directory layout

```
app/
  src/
    index.ts              # plugin + exports
    style.css
    ahp/                  # protocol layer: connection store, session/chat
                          #   channel stores, errors, workspace/trust helpers
    composables/          # useConnection, useRootChannel
    components/           # AhpClient(Stored), session list/view, chat view,
                          #   Composer, FolderPicker, tool/input cards, host modal
    lib/                  # formatting, markdown, shared control styles
  dev/                    # dev harness pages
  scripts/mock-host.mjs   # mock AHP host for local development
```
