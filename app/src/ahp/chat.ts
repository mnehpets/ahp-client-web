/**
 * Chat-channel projection + chat commands.
 *
 * A chat channel (`ahp-chat:/<cid>`) carries `ChatState`: the transcript
 * (`turns`), the in-flight `activeTurn` with its streamed `responseParts`,
 * pending steering/queued messages, and the composer `draft`.
 *
 * Same contract as the root and session channels: the `subscribe` snapshot
 * seeds the projection, then ordered action envelopes replay through the
 * protocol's pure `chatReducer`, idempotent by `serverSeq`.
 *
 * Chat writes are **actions, not RPCs**: sending a message, cancelling a
 * turn, steering, queuing and draft sync all go through `dispatch()` (the
 * write-ahead `dispatchAction` notification). The host echoes each dispatch
 * as an ordered envelope carrying `origin {clientId, clientSeq}` — that echo
 * is the only place channel state changes, so replays stay idempotent. This
 * store tracks our own echoes to report "sending…" and host rejections
 * (`rejectionReason`).
 *
 * History: the transcript is a tail window; `turnsNextCursor` presence means
 * older turns exist and `fetchTurns` pages them in via a `chat/turnsLoaded`
 * envelope (the request's result is intentionally empty).
 */

import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import {
  chatReducer,
  MessageKind,
  type ChatAction,
  type ChatDraftChangedAction,
  type ChatPendingMessageRemovedAction,
  type ChatPendingMessageSetAction,
  type ChatState,
  type ChatSummary,
  type ChatTurnCancelledAction,
  type ChatTurnResumeAction,
  type ChatTurnStartedAction,
  type ChatInputAnswer,
  type ChatInputAnswerState,
  type ChatInputAnswerValueKind,
  type ChatInputRequest,
  type ChatInputResponseKind,
  type ChatToolCallConfirmedAction,
  type ChatToolCallResultConfirmedAction,
  type ChatInputAnswerChangedAction,
  type ChatInputCompletedAction,
  type Message,
  type ResponsePart,
  type StringOrMarkdown,
  type ToolCallState,
  type ToolCallCancellationReason,
  type ToolCallConfirmationReason,
  type Turn,
} from '@microsoft/agent-host-protocol'
import type { AhpClient, Subscription } from '@microsoft/agent-host-protocol/client'
import { describeError, type DescribedError } from './errors'

/**
 * Mirrors of the protocol's `declare const enum`s (values exist at runtime
 * but cannot be imported under `isolatedModules` — see docs/design.md §3).
 */
export const TurnStateValues = {
  Complete: 'complete',
  Cancelled: 'cancelled',
  Error: 'error',
} as const

export const ResponsePartKinds = {
  Markdown: 'markdown',
  ContentRef: 'contentRef',
  ToolCall: 'toolCall',
  Reasoning: 'reasoning',
  SystemNotification: 'systemNotification',
  InputRequest: 'inputRequest',
  Error: 'error',
} as const

export const ToolCallStatuses = {
  Streaming: 'streaming',
  PendingConfirmation: 'pending-confirmation',
  Running: 'running',
  AuthRequired: 'auth-required',
  PendingResultConfirmation: 'pending-result-confirmation',
  Completed: 'completed',
  Cancelled: 'cancelled',
} as const

export const PendingMessageKinds = {
  Steering: 'steering',
  Queued: 'queued',
} as const

/**
 * Wire values for the `type` discriminants of the chat actions this client
 * dispatches, asserted to the protocol's nominal enum member types (the
 * `declare const enum`s are not importable under `isolatedModules`, but every
 * payload field is still checked against the real action interfaces).
 */
const ChatAct = {
  TurnStarted: 'chat/turnStarted',
  TurnCancelled: 'chat/turnCancelled',
  TurnResume: 'chat/turnResume',
  DraftChanged: 'chat/draftChanged',
  PendingMessageSet: 'chat/pendingMessageSet',
  PendingMessageRemoved: 'chat/pendingMessageRemoved',
  ToolCallConfirmed: 'chat/toolCallConfirmed',
  ToolCallResultConfirmed: 'chat/toolCallResultConfirmed',
  InputAnswerChanged: 'chat/inputAnswerChanged',
  InputCompleted: 'chat/inputCompleted',
} as unknown as {
  readonly TurnStarted: ChatTurnStartedAction['type']
  readonly TurnCancelled: ChatTurnCancelledAction['type']
  readonly TurnResume: ChatTurnResumeAction['type']
  readonly DraftChanged: ChatDraftChangedAction['type']
  readonly PendingMessageSet: ChatPendingMessageSetAction['type']
  readonly PendingMessageRemoved: ChatPendingMessageRemovedAction['type']
  readonly ToolCallConfirmed: ChatToolCallConfirmedAction['type']
  readonly ToolCallResultConfirmed: ChatToolCallResultConfirmedAction['type']
  readonly InputAnswerChanged: ChatInputAnswerChangedAction['type']
  readonly InputCompleted: ChatInputCompletedAction['type']
}

/** Nominal enum bridges for confirmation/answer payloads. */
const ConfirmReason = {
  UserAction: 'user-action',
} as unknown as {
  readonly UserAction: ToolCallConfirmationReason.UserAction
}

const CancelReason = {
  Denied: 'denied',
} as unknown as {
  readonly Denied: ToolCallCancellationReason.Denied
}

const Responses = {
  accept: 'accept',
  decline: 'decline',
  cancel: 'cancel',
} as unknown as {
  readonly accept: ChatInputResponseKind.Accept
  readonly decline: ChatInputResponseKind.Decline
  readonly cancel: ChatInputResponseKind.Cancel
}

const AnswerState = {
  Draft: 'draft',
  Submitted: 'submitted',
} as unknown as {
  readonly Draft: ChatInputAnswerState.Draft
  readonly Submitted: ChatInputAnswerState.Submitted
}

const AnswerKind = {
  Text: 'text',
  Number: 'number',
  Boolean: 'boolean',
  Selected: 'selected',
  SelectedMany: 'selected-many',
} as unknown as {
  readonly Text: ChatInputAnswerValueKind.Text
  readonly Number: ChatInputAnswerValueKind.Number
  readonly Boolean: ChatInputAnswerValueKind.Boolean
  readonly Selected: ChatInputAnswerValueKind.Selected
  readonly SelectedMany: ChatInputAnswerValueKind.SelectedMany
}

/** Nominal `PendingMessageKind` values for `chat/pendingMessage*` payloads. */
const PendingKind = {
  Steering: 'steering',
  Queued: 'queued',
} as unknown as {
  readonly Steering: ChatPendingMessageSetAction['kind']
  readonly Queued: ChatPendingMessageSetAction['kind']
}

function pendingKind(kind: 'steering' | 'queued'): ChatPendingMessageSetAction['kind'] {
  return kind === 'steering' ? PendingKind.Steering : PendingKind.Queued
}

/** Short label for how a turn ended (`complete` / `cancelled` / `error`). */
export function turnStateLabel(state: Turn['state']): string {
  switch (String(state)) {
    case 'complete':
      return 'complete'
    case 'cancelled':
      return 'cancelled'
    case 'error':
      return 'error'
    default:
      return String(state)
  }
}

/** Short label for a tool-call lifecycle status. */
export function toolCallStatusLabel(status: ToolCallState['status']): string {
  switch (String(status)) {
    case 'streaming':
      return 'streaming input'
    case 'pending-confirmation':
      return 'awaiting confirmation'
    case 'running':
      return 'running'
    case 'auth-required':
      return 'authentication required'
    case 'pending-result-confirmation':
      return 'awaiting result confirmation'
    case 'completed':
      return 'completed'
    case 'cancelled':
      return 'cancelled'
    default:
      return String(status)
  }
}

/**
 * Tool calls that block the turn: the chat status derives `InputNeeded` from
 * exactly these (plus open input requests) — see docs/design.md §4.
 */
export function isBlockingToolCall(status: ToolCallState['status']): boolean {
  const s = String(status)
  return s === 'pending-confirmation' || s === 'pending-result-confirmation' || s === 'auth-required'
}

/** Flatten `StringOrMarkdown` (`string | { markdown: string }`) to a string. */
export function textOf(value: StringOrMarkdown): string {
  return typeof value === 'string' ? value : value.markdown
}

/** One-line summary of a chat input request (`ChatInputRequest`). */
export function chatInputSummary(request: ChatInputRequest): string {
  const questions = request.questions?.length ?? 0
  return request.message ?? `${questions} question${questions === 1 ? '' : 's'}`
}

/** A chat's role in its session, from `defaultChat` + `ChatOrigin.kind`. */
export function chatRole(chat: ChatSummary, defaultChatUri?: string): string {
  if (chat.resource === defaultChatUri) return 'Main'
  switch (chat.origin ? String(chat.origin.kind) : '') {
    case 'sideChat':
      return 'Side'
    case 'fork':
      return 'Fork'
    case 'tool':
      return 'Tool'
    default:
      return 'Chat'
  }
}

/**
 * Display label for a chat: its role (Main/Side/Fork/…) plus the host's title
 * when the title adds information. Hosts often leave titles empty, generic,
 * or copied from the session title (pi names everything after the first
 * message) — in those cases the role alone is the label and the session view's
 * header carries the human name.
 */
export function chatLabel(
  chat: ChatSummary,
  defaultChatUri?: string,
  sessionTitle?: string,
): string {
  const role = chatRole(chat, defaultChatUri)
  const title = (chat.title ?? '').trim()
  const lower = title.toLowerCase()
  const redundant =
    !title ||
    lower === 'new chat' ||
    lower.startsWith(role.toLowerCase()) ||
    (sessionTitle !== undefined && lower === sessionTitle.trim().toLowerCase())
  return redundant ? role : `${role} · ${title}`
}

/**
 * The turn a `chat/turnResume` would act on: the latest turn must have ended
 * in `error` with a final error part marked `resumable`. Everything else is a
 * reducer no-op, so the UI only offers the action when this matches.
 */
export function resumableTurn(state: ChatState): Turn | null {
  const turn = state.turns[state.turns.length - 1]
  if (!turn || String(turn.state) !== 'error') return null
  const last = turn.responseParts[turn.responseParts.length - 1]
  if (!last || String(last.kind) !== 'error') return null
  return 'resumable' in last && last.resumable ? turn : null
}

/**
 * Per-message `model` / `agent` selection — the fields a composer adds to
 * every message it sends (turn start, steering, queueing, draft sync).
 */
export type MessageSelection = Pick<Message, 'model' | 'agent'>

/** Simplified answer value from the UI, bridged into `ChatInputAnswerValue`. */
export type DraftValue =
  | { kind: 'text'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'selected'; value: string }
  | { kind: 'selected-many'; value: string[] }

/** Build a protocol answer (draft or final) from a UI value. */
export function answerFor(value: DraftValue, submitted = false): ChatInputAnswer {
  const state = submitted ? AnswerState.Submitted : AnswerState.Draft
  switch (value.kind) {
    case 'text':
      return { state, value: { kind: AnswerKind.Text, value: value.value } }
    case 'number':
      return { state, value: { kind: AnswerKind.Number, value: value.value } }
    case 'boolean':
      return { state, value: { kind: AnswerKind.Boolean, value: value.value } }
    case 'selected':
      return { state, value: { kind: AnswerKind.Selected, value: value.value } }
    case 'selected-many':
      return { state, value: { kind: AnswerKind.SelectedMany, value: value.value } }
  }
}

/**
 * The write-path subset handed to transcript leaves (ToolCallCard,
 * InputRequestCard) so they can approve/answer without owning the channel.
 */
export interface ChatWriteActions {
  /** Approve a pending tool call (`chat/toolCallConfirmed`). */
  confirmToolCall: (
    turnId: string,
    toolCallId: string,
    opts?: { editedToolInput?: string; selectedOptionId?: string },
  ) => void
  /** Deny a pending tool call (`chat/toolCallConfirmed`, `approved: false`). */
  denyToolCall: (
    turnId: string,
    toolCallId: string,
    opts?: { selectedOptionId?: string; reasonMessage?: string },
  ) => void
  /** Approve or deny a tool's result (`chat/toolCallResultConfirmed`). */
  confirmToolResult: (turnId: string, toolCallId: string, approved: boolean) => void
  /** Sync one answer draft (`chat/inputAnswerChanged`); `undefined` clears it. */
  answerInput: (requestId: string, questionId: string, answer: ChatInputAnswer | undefined) => void
  /** Submit an input request (`chat/inputCompleted`). */
  completeInput: (
    requestId: string,
    response: 'accept' | 'decline' | 'cancel',
    answers?: Record<string, ChatInputAnswer>,
  ) => void
}

/** Whether a synced `draft` already matches the composer (text + selection). */
function sameDraft(a: Message, b: Message): boolean {
  return (
    a.text === b.text &&
    (a.model?.id ?? '') === (b.model?.id ?? '') &&
    JSON.stringify(a.model?.config ?? null) === JSON.stringify(b.model?.config ?? null) &&
    (a.agent?.uri ?? '') === (b.agent?.uri ?? '')
  )
}

/**
 * The selection to prefill a composer with: the draft's own choice, else the
 * newest message that recorded one. The host's state is the memory — the
 * client keeps no per-chat store of its own.
 */
export function prefillSelection(state: ChatState): MessageSelection {
  // The draft *is* the composer state — its selection stands even when empty.
  if (state.draft) return { model: state.draft.model, agent: state.draft.agent }
  const newestFirst = [
    state.activeTurn?.message,
    ...[...state.turns].reverse().map((t) => t.message),
  ]
  for (const message of newestFirst) {
    if (message && (message.model || message.agent)) {
      return { model: message.model, agent: message.agent }
    }
  }
  return {}
}

export type ChatChannelStatus = 'loading' | 'open' | 'error' | 'closed'

export interface ChatChannelStore extends ChatWriteActions {
  /** Chat channel URI this projection is bound to. */
  uri: string
  /** Current `ChatState`; `null` until the `subscribe` snapshot arrives. */
  state: ComputedRef<ChatState | null>
  status: ComputedRef<ChatChannelStatus>
  /** Channel-level failure (subscribe/consume), with its provenance. */
  error: ComputedRef<DescribedError | null>
  /** Last command failure or host rejection of one of our dispatches. */
  actionError: ComputedRef<DescribedError | null>
  /** Highest `serverSeq` applied to `state` (0 until the snapshot arrives). */
  seenServerSeq: ComputedRef<number>
  /** Dispatches of ours whose echo has not arrived yet ("sending…"). */
  pendingSends: ComputedRef<number>
  /** True while a `fetchTurns` page is in flight. */
  loadingOlder: ComputedRef<boolean>

  /** Start a turn with a user message (`chat/turnStarted`). */
  sendMessage: (text: string, selection?: MessageSelection) => void
  /** Cancel the in-flight turn (`chat/turnCancelled`). */
  cancelTurn: () => void
  /** Resume the latest resumable errored turn (`chat/turnResume`). */
  resumeTurn: () => void
  /** Inject a steering message into the running turn (`chat/pendingMessageSet`). */
  sendSteering: (text: string, selection?: MessageSelection) => void
  /** Queue a message to auto-start after the current turn (`chat/pendingMessageSet`). */
  sendQueued: (text: string, selection?: MessageSelection) => void
  /** Withdraw a pending steering/queued message (`chat/pendingMessageRemoved`). */
  removePending: (kind: 'steering' | 'queued', id: string) => void
  /** Debounced composer sync (`chat/draftChanged`); empty text clears the draft. */
  syncDraft: (text: string, selection?: MessageSelection) => void
  /** Page older turns into the transcript (`fetchTurns` → `chat/turnsLoaded`). */
  loadOlderTurns: () => Promise<void>
  // Approvals + elicitations — see ChatWriteActions.

  /** Terminate the local subscription consumer (releases via `unsubscribe`). */
  close: () => void
}

/** How many completed turns a fresh `subscribe` asks the host to keep in view. */
const SUBSCRIBE_TURN_VIEW = 20

/** Debounce for `chat/draftChanged` sync. */
const DRAFT_SYNC_MS = 600

/**
 * Project one `ahp-chat:` channel and expose its write path. The caller
 * (`openChat`) owns the returned store's lifetime.
 */
export function createChatChannelStore(
  client: AhpClient,
  uri: string,
  clientId: string,
): ChatChannelStore {
  const state = shallowRef<ChatState | null>(null)
  const status = ref<ChatChannelStatus>('loading')
  const error = ref<DescribedError | null>(null)
  const actionError = ref<DescribedError | null>(null)
  const seenServerSeq = ref(0)
  const loadingOlder = ref(false)

  /** Our dispatched `clientSeq`s awaiting their echo. */
  const pendingSeqs = new Set<number>()
  const pendingSends = ref(0)

  let subscription: Subscription | null = null
  let closed = false
  let draftTimer: ReturnType<typeof setTimeout> | null = null

  void open()

  async function open(): Promise<void> {
    try {
      const { result, subscription: sub } = await client.subscribe(uri, {
        view: { turns: SUBSCRIBE_TURN_VIEW },
      })
      subscription = sub
      if (closed) {
        void sub.close()
        return
      }
      const snapshot = result.snapshot
      if (snapshot) {
        state.value = snapshot.state as ChatState
        seenServerSeq.value = snapshot.fromSeq
      }
      status.value = 'open'
      void consume(sub)
    } catch (e) {
      if (!closed) {
        status.value = 'error'
        error.value = describeError(e)
      }
    }
  }

  /** Drain the subscription: ordered envelopes through `chatReducer`. */
  async function consume(sub: Subscription): Promise<void> {
    try {
      for await (const event of sub) {
        if (event.type !== 'action') continue
        const envelope = event.params
        if (envelope.serverSeq <= seenServerSeq.value || !state.value) continue

        // Reconcile our own write-ahead dispatches with their echo.
        const origin = envelope.origin
        if (origin && origin.clientId === clientId && pendingSeqs.delete(origin.clientSeq)) {
          pendingSends.value = pendingSeqs.size
        }

        if (envelope.rejectionReason) {
          // The host rejected the action — it never landed in server state.
          actionError.value = {
            origin: 'host',
            errorType: String(envelope.action.type),
            message: `Rejected: ${envelope.rejectionReason}`,
          }
          seenServerSeq.value = envelope.serverSeq
          continue
        }

        state.value = chatReducer(state.value, envelope.action as ChatAction)
        seenServerSeq.value = envelope.serverSeq
      }
      if (!closed) status.value = 'closed'
    } catch (e) {
      if (!closed) {
        status.value = 'error'
        error.value = describeError(e)
      }
    }
  }

  // ─── Commands (write-ahead dispatches) ────────────────────────────────────

  function dispatch(action: ChatAction): void {
    if (closed) return
    try {
      const { clientSeq } = client.dispatch(uri, action)
      pendingSeqs.add(clientSeq)
      pendingSends.value = pendingSeqs.size
      actionError.value = null
    } catch (e) {
      actionError.value = describeError(e)
    }
  }

  function userMessage(text: string, selection?: MessageSelection): Message {
    return { text, origin: { kind: MessageKind.User }, ...(selection ?? {}) }
  }

  function sendMessage(text: string, selection?: MessageSelection): void {
    const trimmed = text.trim()
    if (!trimmed) return
    if (draftTimer) {
      clearTimeout(draftTimer)
      draftTimer = null
    }
    dispatch({
      type: ChatAct.TurnStarted,
      turnId: crypto.randomUUID(),
      startedAt: new Date().toISOString(),
      message: userMessage(trimmed, selection),
    })
    // The composer is spent — retract any synced draft.
    if (state.value?.draft) dispatch({ type: ChatAct.DraftChanged })
  }

  function cancelTurn(): void {
    const turn = state.value?.activeTurn
    if (!turn) return
    const duration = Math.max(0, Date.now() - Date.parse(turn.startedAt))
    dispatch({ type: ChatAct.TurnCancelled, turnId: turn.id, duration })
  }

  function resumeTurn(): void {
    const turn = state.value ? resumableTurn(state.value) : null
    if (turn) dispatch({ type: ChatAct.TurnResume, turnId: turn.id })
  }

  function sendSteering(text: string, selection?: MessageSelection): void {
    const trimmed = text.trim()
    if (!trimmed) return
    dispatch({
      type: ChatAct.PendingMessageSet,
      kind: PendingKind.Steering,
      id: crypto.randomUUID(),
      message: userMessage(trimmed, selection),
    })
  }

  function sendQueued(text: string, selection?: MessageSelection): void {
    const trimmed = text.trim()
    if (!trimmed) return
    dispatch({
      type: ChatAct.PendingMessageSet,
      kind: PendingKind.Queued,
      id: crypto.randomUUID(),
      message: userMessage(trimmed, selection),
    })
  }

  function removePending(kind: 'steering' | 'queued', id: string): void {
    dispatch({ type: ChatAct.PendingMessageRemoved, kind: pendingKind(kind), id })
  }

  function syncDraft(text: string, selection?: MessageSelection): void {
    if (draftTimer) clearTimeout(draftTimer)
    draftTimer = setTimeout(() => {
      draftTimer = null
      const current = state.value?.draft
      if (!text.trim()) {
        if (current) dispatch({ type: ChatAct.DraftChanged })
        return
      }
      const draft = userMessage(text, selection)
      if (current && sameDraft(current, draft)) return
      dispatch({ type: ChatAct.DraftChanged, draft })
    }, DRAFT_SYNC_MS)
  }

  function confirmToolCall(
    turnId: string,
    toolCallId: string,
    opts?: { editedToolInput?: string; selectedOptionId?: string },
  ): void {
    dispatch({
      type: ChatAct.ToolCallConfirmed,
      turnId,
      toolCallId,
      approved: true,
      confirmed: ConfirmReason.UserAction,
      ...(opts?.editedToolInput !== undefined ? { editedToolInput: opts.editedToolInput } : {}),
      ...(opts?.selectedOptionId !== undefined ? { selectedOptionId: opts.selectedOptionId } : {}),
    })
  }

  function denyToolCall(
    turnId: string,
    toolCallId: string,
    opts?: { selectedOptionId?: string; reasonMessage?: string },
  ): void {
    dispatch({
      type: ChatAct.ToolCallConfirmed,
      turnId,
      toolCallId,
      approved: false,
      reason: CancelReason.Denied,
      ...(opts?.selectedOptionId !== undefined ? { selectedOptionId: opts.selectedOptionId } : {}),
      ...(opts?.reasonMessage !== undefined ? { reasonMessage: opts.reasonMessage } : {}),
    })
  }

  function confirmToolResult(turnId: string, toolCallId: string, approved: boolean): void {
    dispatch({ type: ChatAct.ToolCallResultConfirmed, turnId, toolCallId, approved })
  }

  function answerInput(
    requestId: string,
    questionId: string,
    answer: ChatInputAnswer | undefined,
  ): void {
    dispatch({ type: ChatAct.InputAnswerChanged, requestId, questionId, answer })
  }

  function completeInput(
    requestId: string,
    response: 'accept' | 'decline' | 'cancel',
    answers?: Record<string, ChatInputAnswer>,
  ): void {
    dispatch({
      type: ChatAct.InputCompleted,
      requestId,
      response: Responses[response],
      ...(answers ? { answers } : {}),
    })
  }

  async function loadOlderTurns(): Promise<void> {
    const cursor = state.value?.turnsNextCursor
    if (!cursor || loadingOlder.value) return
    loadingOlder.value = true
    try {
      // The result is empty by design: the host dispatches `chat/turnsLoaded`
      // (already ordered in our subscription) before it replies.
      await client.request('fetchTurns', { channel: uri, cursor })
    } catch (e) {
      actionError.value = describeError(e)
    } finally {
      loadingOlder.value = false
    }
  }

  function close(): void {
    if (closed) return
    closed = true
    status.value = 'closed'
    if (draftTimer) clearTimeout(draftTimer)
    subscription?.close().catch(() => {})
    subscription = null
  }

  return {
    uri,
    state: computed(() => state.value),
    status: computed(() => status.value),
    error: computed(() => error.value),
    actionError: computed(() => actionError.value),
    seenServerSeq: computed(() => seenServerSeq.value),
    pendingSends: computed(() => pendingSends.value),
    loadingOlder: computed(() => loadingOlder.value),
    sendMessage,
    cancelTurn,
    resumeTurn,
    sendSteering,
    sendQueued,
    removePending,
    syncDraft,
    loadOlderTurns,
    confirmToolCall,
    denyToolCall,
    confirmToolResult,
    answerInput,
    completeInput,
    close,
  }
}

/** Narrow a response part to its `ToolCallResponsePart` payload, if any. */
export function toolCallOf(part: ResponsePart): ToolCallState | null {
  return String(part.kind) === 'toolCall' && 'toolCall' in part ? part.toolCall : null
}
