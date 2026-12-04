/**
 * Session-channel projection + session protocol helpers.
 *
 * A session channel (`ahp-session:/<uuid>`) carries `SessionState`: the
 * session lifecycle, its chats catalog, and the `inputNeeded` roll-up that
 * aggregates outstanding input across every chat (see docs/design.md §3).
 *
 * Same contract as the root channel: the snapshot from `subscribe` seeds the
 * projection, then ordered action envelopes keep it current by replaying
 * through the protocol's pure `sessionReducer`, idempotent by `serverSeq`.
 * One store is created per session URI via
 * `AhpConnectionStore.openSession()` and closed when the view goes away or
 * the connection drops.
 */

import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import {
  sessionReducer,
  type AgentCustomization,
  type ChildCustomization,
  type Customization,
  type CustomizationEnablement,
  type CustomizationEnablementKind,
  type SessionAction,
  type SessionCustomizationToggledAction,
  type SessionIsReadChangedAction,
  type SessionInputRequest,
  type SessionState,
  type SessionStatus,
} from '@microsoft/agent-host-protocol'
import type { AhpClient, Subscription } from '@microsoft/agent-host-protocol/client'
import { describeError, type DescribedError } from './errors'

/**
 * Bit flags of the `SessionStatus` bitset. Mirrors the protocol's
 * `SessionStatus` enum (a `declare const enum`, which is not usable as a
 * value under `isolatedModules`): Idle=1, Error=2, InProgress=8,
 * InputNeeded=24 (implies InProgress), IsRead=32, IsArchived=64.
 */
export const SessionStatusBits = {
  Idle: 1,
  Error: 2,
  InProgress: 8,
  InputNeeded: 24,
  IsRead: 32,
  IsArchived: 64,
} as const

export interface SessionStatusFlags {
  idle: boolean
  error: boolean
  /** Matches an ordinary in-progress turn *and* an input-blocked one (24 includes 8). */
  inProgress: boolean
  /** A turn is blocked waiting for user input or tool confirmation. */
  inputNeeded: boolean
  isRead: boolean
  isArchived: boolean
}

/** Decode a `SessionStatus` bitset — always bitwise checks, never equality. */
export function sessionStatusFlags(status: SessionStatus): SessionStatusFlags {
  return {
    idle: (status & SessionStatusBits.Idle) !== 0,
    error: (status & SessionStatusBits.Error) !== 0,
    inProgress: (status & SessionStatusBits.InProgress) !== 0,
    inputNeeded: (status & SessionStatusBits.InputNeeded) === SessionStatusBits.InputNeeded,
    isRead: (status & SessionStatusBits.IsRead) !== 0,
    isArchived: (status & SessionStatusBits.IsArchived) !== 0,
  }
}

/** Short label for a `SessionLifecycle` value (`creating` / `ready` / `failed`). */
export function sessionLifecycleLabel(lifecycle: SessionState['lifecycle']): string {
  return String(lifecycle)
}

/** Short label for a `SessionInputRequest` discriminant. */
export function inputRequestKindLabel(kind: SessionInputRequest['kind']): string {
  switch (String(kind)) {
    case 'chatInput':
      return 'chat input'
    case 'toolConfirmation':
      return 'tool confirmation'
    case 'toolClientExecution':
      return 'client tool execution'
    case 'toolAuthentication':
      return 'MCP authentication'
    default:
      return 'input'
  }
}

/** One-line human summary of an outstanding input request. */
export function inputRequestSummary(request: SessionInputRequest): string {
  if ('request' in request) {
    const questions = request.request.questions?.length ?? 0
    return request.request.message ?? `${questions} question${questions === 1 ? '' : 's'}`
  }
  // The remaining variants all wrap a tool call awaiting something.
  return request.toolCall.intention ?? request.toolCall.displayName
}

// ─── Customizations (session settings) ──────────────────────────────────────

/**
 * Wire values for the session actions this client dispatches, asserted to the
 * protocol's nominal enum member types (same bridge pattern as `chat.ts` —
 * the `declare const enum`s are not importable under `isolatedModules`).
 */
const SessionAct = {
  CustomizationToggled: 'session/customizationToggled',
  IsReadChanged: 'session/isReadChanged',
} as unknown as {
  readonly CustomizationToggled: SessionCustomizationToggledAction['type']
  readonly IsReadChanged: SessionIsReadChangedAction['type']
}

/** Nominal `CustomizationEnablementKind` values for enablement decisions. */
const EnableKind = {
  Global: 'global',
  Workspace: 'workspace',
  Session: 'session',
} as unknown as {
  readonly Global: CustomizationEnablementKind.Global
  readonly Workspace: CustomizationEnablementKind.Workspace
  readonly Session: CustomizationEnablementKind.Session
}

/** Short label for a customization type (plugin / directory / agent / …). */
export function customizationTypeLabel(type: unknown): string {
  return String(type) === 'mcpServer' ? 'MCP server' : String(type)
}

/**
 * Effective on/off of a customization entry. Plugins and MCP servers carry
 * explicit enablement decisions (most specific wins: session → workspace →
 * global); everything else has a plain `enabled` flag where absent means on.
 */
export function customizationEnabled(entry: Customization | ChildCustomization): boolean {
  const withEnablement = entry as { enablement?: CustomizationEnablement[]; enabled?: boolean }
  const decisions = withEnablement.enablement
  if (decisions?.length) {
    for (const kind of [EnableKind.Session, EnableKind.Workspace, EnableKind.Global]) {
      const decision = decisions.find((d) => String(d.kind) === String(kind))
      if (decision) return decision.enabled
    }
  }
  return withEnablement.enabled !== false
}

/**
 * The complete replacement `enablement` list for flipping an entry.
 * `session/customizationToggled` replaces *all* explicit decisions, so the
 * toggle is carried at session scope while workspace/global decisions are
 * preserved and resent.
 */
export function toggledEnablement(
  entry: Customization | ChildCustomization,
): CustomizationEnablement[] {
  const existing = 'enablement' in entry ? (entry.enablement ?? []) : []
  const preserved = existing.filter((d) => String(d.kind) !== String(EnableKind.Session))
  return [{ kind: EnableKind.Session, enabled: !customizationEnabled(entry) }, ...preserved]
}

/** Find a customization by id — top-level entries first, then container children. */
export function findCustomization(
  state: SessionState,
  id: string,
): Customization | ChildCustomization | null {
  for (const top of state.customizations ?? []) {
    if (top.id === id) return top
    for (const child of childrenOf(top)) {
      if (child.id === id) return child
    }
  }
  return null
}

/** Children of a container customization (plugins, directories). */
export function childrenOf(entry: Customization): ChildCustomization[] {
  return 'children' in entry ? (entry.children ?? []) : []
}

/** Agent picker entry: one `AgentCustomization` from anywhere in the tree. */
export interface AgentOption {
  uri: string
  name: string
  description?: string
  /** Model the agent is pinned to (absent = inherit the session default). */
  model?: string
  /** Pickable: enabled and not `disableUserInvocation`. */
  selectable: boolean
}

/** The session's custom agents (`AgentCustomization` children) for pickers/labels. */
export function agentOptions(source: { customizations?: Customization[] }): AgentOption[] {
  const out: AgentOption[] = []
  for (const top of source.customizations ?? []) {
    for (const child of childrenOf(top)) {
      if (String(child.type) !== 'agent') continue
      const agent = child as AgentCustomization
      out.push({
        uri: agent.uri,
        name: agent.name,
        ...(agent.description ? { description: agent.description } : {}),
        ...(agent.model ? { model: agent.model } : {}),
        selectable: !agent.disableUserInvocation && agent.enabled !== false,
      })
    }
  }
  return out
}

export type SessionChannelStatus = 'loading' | 'open' | 'error' | 'closed'

export interface SessionChannelStore {
  /** Session channel URI this projection is bound to. */
  uri: string
  /** Current `SessionState`; `null` until the `subscribe` snapshot arrives. */
  state: ComputedRef<SessionState | null>
  status: ComputedRef<SessionChannelStatus>
  /** Channel-level failure (subscribe/consume), with its provenance. */
  error: ComputedRef<DescribedError | null>
  /** Highest `serverSeq` applied to `state` (0 until the snapshot arrives). */
  seenServerSeq: ComputedRef<number>
  /** Last command failure or host rejection of one of our dispatches. */
  actionError: ComputedRef<DescribedError | null>
  /** Toggle a customization's enablement (`session/customizationToggled`). */
  toggleCustomization: (id: string) => void
  /** Mark the session read (`session/isReadChanged`) — clears the sidebar dot. */
  markRead: () => void
  /** Terminate the local subscription consumer (releases via `unsubscribe`). */
  close: () => void
}

/**
 * Project one `ahp-session:` channel. The caller (`openSession`) owns the
 * returned store's lifetime.
 */
export function createSessionChannelStore(client: AhpClient, uri: string): SessionChannelStore {
  const state = shallowRef<SessionState | null>(null)
  const status = ref<SessionChannelStatus>('loading')
  const error = ref<DescribedError | null>(null)
  const actionError = ref<DescribedError | null>(null)
  const seenServerSeq = ref(0)

  let subscription: Subscription | null = null
  let closed = false

  void open()

  async function open(): Promise<void> {
    try {
      const { result, subscription: sub } = await client.subscribe(uri)
      subscription = sub
      if (closed) {
        void sub.close()
        return
      }
      const snapshot = result.snapshot
      if (snapshot) {
        state.value = snapshot.state as SessionState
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

  /** Drain the subscription: ordered envelopes through `sessionReducer`. */
  async function consume(sub: Subscription): Promise<void> {
    try {
      for await (const event of sub) {
        if (event.type !== 'action') continue
        const envelope = event.params
        if (envelope.serverSeq <= seenServerSeq.value || !state.value) continue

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

        state.value = sessionReducer(state.value, envelope.action as SessionAction)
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

  /** Write-ahead dispatch of a session action (echo applies it to `state`). */
  function dispatch(action: SessionAction): void {
    if (closed) return
    try {
      client.dispatch(uri, action)
      actionError.value = null
    } catch (e) {
      actionError.value = describeError(e)
    }
  }

  function toggleCustomization(id: string): void {
    const entry = state.value ? findCustomization(state.value, id) : null
    if (!entry) return
    dispatch({
      type: SessionAct.CustomizationToggled,
      id,
      enablement: toggledEnablement(entry),
    })
  }

  function markRead(): void {
    dispatch({ type: SessionAct.IsReadChanged, isRead: true })
  }

  function close(): void {
    if (closed) return
    closed = true
    status.value = 'closed'
    void subscription?.close()
    subscription = null
  }

  return {
    uri,
    state: computed(() => state.value),
    status: computed(() => status.value),
    error: computed(() => error.value),
    seenServerSeq: computed(() => seenServerSeq.value),
    actionError: computed(() => actionError.value),
    toggleCustomization,
    markRead,
    close,
  }
}
