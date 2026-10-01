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
| Optimistic local actions | Web client | Applied locally with `clientSeq`, reconciled on echo (`origin {client, clientSeq}`) |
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
- Client-originated actions: dispatch through the same reducer locally (optimistic),
  tag with `clientSeq`, reconcile on the echoed envelope.
- Vue binding: expose the per-channel state via composables
  (`useRootChannel()`, `useSession(uri)`, `useChat(uri)`); convert to shallow refs,
  never deep-proxy large state trees (turns can be big).
- Snapshot + `fromSeq` replay covers reconnect gaps.

Open: whether to wrap in pinia or keep plain module-level state. Lean plain
state first; the protocol already dictates the shape.

## 4. Message flows

### Session list & status

- `listSessions` on connect; maintain cache keyed by `resource`.
- Apply the three root notifications; treat `SessionSummary.status` as a bitset
  (`Idle=1, Error=2, InProgress=8, InputNeeded=24, IsRead=32, IsArchived=64`);
  always bitwise checks.
- `SessionState.inputNeeded` gives the "why is it blocked" roll-up (chat input,
  tool confirmation, tool client execution, tool auth) without subscribing to chats.

### Conversation

- Turn history: `turns` + `turnsNextCursor` → `fetchTurns` on scroll-up.
- Streaming: `chat/responsePart` creates parts, `chat/delta` appends markdown,
  `chat/reasoning` appends reasoning.
- Sending: user composes `Message` (text, attachments, `model`/`agent` selection) →
  `chat/turnStarted`; mid-turn extras go via steering (`chat/pendingMessageSet`,
  kind `steering`) or queue (kind `queued`).
- Interruption: `chat/turnCancelled`. Errors: turn ends `error`; if the final
  `ErrorResponsePart.resumable`, offer `chat/turnResume`.

### Tool calls & approvals

Render the spec's status machine:
`streaming → pending-confirmation → running → (auth-required) → pending-result-confirmation → completed | cancelled`.

- `pending-confirmation`: binary approve/deny via `chat/toolCallConfirmed`; render
  server-provided `options` when present; allow `editedToolInput` when `editable`.
- `pending-result-confirmation`: `chat/toolCallResultConfirmed`.
- Unrecognized client-tool call → `chat/toolCallConfirmed { approved: false, reason: 'denied' }`.

### Input requests (elicitation)

- Live `InputRequestResponsePart` in the active turn; answers via
  `chat/inputAnswerChanged` (debounced drafts) then `chat/inputCompleted`.
- Session-level mirror in `inputNeeded` lets a session-list-only client answer too
  (dispatch to the chat URI without subscribing).

## 5. Settings: agents, models, customizations

- **Catalogue** from `RootState.agents` → `AgentInfo { provider, displayName, models[] }`.
- **Model config**: `SessionModelInfo.configSchema` is a form schema (object with
  properties, enums, labels); render as a generated form, submit values in
  `ModelSelection.config` on each message.
- **Selection is per message**: `Message.model` / `Message.agent`; remember the
  last-used selection per chat for prefill; historic turns record what was used
  (for edit-and-resend).
- **Customizations** (`SessionState.customizations`): render plugins/directories and
  children (agents, skills, prompts, rules, hooks, MCP servers); toggle via
  `session/customizationToggled` carrying the **complete** enablement array
  (session/workspace/global, descending specificity).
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

- Left: session list (status badges, unread dots from IsRead, activity subtitle).
- Center: chat transcript (turns as cards; streaming markdown; tool call cards inline
  with approval affordances; input-request forms inline).
- Right: inspector — session state, inputNeeded, customizations, model/agent picker,
  changesets. Collapsible.
- Top of composer: model/agent selectors + attachment button.
- flowbite-vue components: drawer/sidebar, cards, badges, buttons, dropdowns, modals
  for confirmations, textarea for composer.

## 8. Error handling & reconnection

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

## 11. Directory layout (intended)

```
app/
  src/
    main.ts
    App.vue
    ahp/                # connection lifecycle, subscription manager, reconcile glue
    composables/        # per-channel state exposed as composables
    components/
      session/          # list, badges, settings panel
      chat/             # transcript, turn, response parts, composer
      tools/            # tool call cards, confirmation UI
      common/           # flowbite wrappers
    types/              # view-model types derived from protocol types
```
