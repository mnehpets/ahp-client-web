/**
 * AHP connection lifecycle + root-channel state store.
 *
 * The host owns all truth; this module keeps a local projection of the
 * `ahp-root://` channel: a snapshot applied at handshake, then kept current
 * by replaying ordered action envelopes through the protocol's pure
 * `rootReducer` (see docs/design.md §3).
 *
 * State is held in shallow refs on purpose — channel state trees can be
 * large and must never be deep-proxied by Vue.
 */

import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import {
  rootReducer,
  SUPPORTED_PROTOCOL_VERSIONS,
  type ActionEnvelope,
  type InitializeResult,
  type RootAction,
  type RootConfigChangedAction,
  type RootState,
  type SessionSummary,
} from '@microsoft/agent-host-protocol'
import { AhpClient, type Subscription } from '@microsoft/agent-host-protocol/client'
import { WebSocketTransport } from '@microsoft/agent-host-protocol/ws'
import { describeError, type DescribedError } from './errors'
import { createSessionChannelStore, type SessionChannelStore } from './session'
import { createChatChannelStore, type ChatChannelStore } from './chat'
import { readWorkspaceTrust, sameFolder, WORKSPACE_TRUST_KEY, type WorkspaceTrust } from './workspace'

export const ROOT_URI = 'ahp-root://' as const

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error'

export interface ConnectionStoreOptions {
  /** Initial host URL shown on the connect form. */
  initialHostUrl?: string
  /** Initial client ID shown on the connect form. */
  initialClientId?: string
}

/**
 * Create one connection store per AHP connection. The app root creates and
 * provides a single instance (`provideConnection`); an embedding host can
 * create several, each with its own scope and lifecycle. Persistence of the
 * host URL and client ID is the embedder's concern — the store never touches
 * localStorage.
 */
export function createConnectionStore(options: ConnectionStoreOptions = {}): AhpConnectionStore {
  // ─── Reactive state ───────────────────────────────────────────────────────

  const status = ref<ConnectionStatus>('idle')
  const error = ref<DescribedError | null>(null)
  const hostUrl = ref(options.initialHostUrl ?? '')
  const clientId = ref(options.initialClientId ?? newClientId())
  const initializeResult = shallowRef<InitializeResult | null>(null)
  const rootState = shallowRef<RootState>({ agents: [] })

  const trustError = ref<DescribedError | null>(null)

  /** Highest `serverSeq` applied to `rootState` (0 before the handshake). */
  const seenServerSeq = ref(0)

  /**
   * Cached session catalogue. The session list is **not** part of the root
   * state tree (it can be arbitrarily large): clients fetch it imperatively
   * with `root/listSessions` and keep it live via the `root/sessionAdded` /
   * `root/sessionRemoved` / `root/sessionSummaryChanged` notifications.
   */
  const sessions = shallowRef<SessionSummary[]>([])
  const sessionsLoaded = ref(false)
  const sessionsError = ref<DescribedError | null>(null)

  /** Live per-session channel projections, keyed by session URI. */
  const sessionChannels = new Map<string, SessionChannelStore>()

  /** Live per-chat channel projections, keyed by chat URI. */
  const chatChannels = new Map<string, ChatChannelStore>()

  let activeClient: AhpClient | null = null
  /**
   * Bumped on every connect()/disconnect(). An in-flight dial that is
   * superseded (host URL changed, explicit disconnect) abandons itself
   * instead of clobbering the newer connection state.
   */
  let connectEpoch = 0

  // ─── Connection lifecycle ─────────────────────────────────────────────────

  /** Connect to an AHP host: WebSocket → `initialize` → subscribe `ahp-root://`. */
  async function connect(): Promise<void> {
    if (status.value === 'connecting' || status.value === 'connected') return

    const url = normalizeUrl(hostUrl.value.trim())
    if (!url) {
      error.value = { origin: 'internal', message: 'Enter a host URL, e.g. ws://localhost:8765' }
      status.value = 'error'
      return
    }
    hostUrl.value = url

    status.value = 'connecting'
    error.value = null
    initializeResult.value = null
    rootState.value = { agents: [] }
    seenServerSeq.value = 0
    trustError.value = null
    resetSessionState()

    const epoch = ++connectEpoch

    try {
      const transport = await WebSocketTransport.connect(url)
      const client = new AhpClient(transport)
      client.connect()
      if (epoch !== connectEpoch) {
        // A newer connect()/disconnect() superseded this dial (e.g. the host
        // URL changed while we were connecting) — abandon it.
        try {
          void client.shutdown()
        } catch {
          // Already closed.
        }
        return
      }
      activeClient = client

      // Attach locally *before* the handshake round-trip: the URI is part of
      // `initialSubscriptions`, so no `subscribe` request is sent, but the
      // event iterator buffers anything that arrives while we await `initialize`.
      const rootSub = client.attachSubscription(ROOT_URI)

      const init = await client.initialize({
        clientId: clientId.value,
        protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
        initialSubscriptions: [ROOT_URI],
      })

      const rootSnapshot = init.snapshots.find((s) => s.resource === ROOT_URI)
      rootState.value = (rootSnapshot?.state as RootState | undefined) ?? { agents: [] }
      seenServerSeq.value = rootSnapshot?.fromSeq ?? init.serverSeq
      initializeResult.value = init
      status.value = 'connected'

      void consumeRootChannel(client, rootSub)
      void refreshSessions()
    } catch (e) {
      if (epoch !== connectEpoch) return
      activeClient = null
      error.value = describeError(e)
      status.value = 'error'
    }
  }

  /** Tear down the current connection (if any) and return to the idle state. */
  function disconnect(): void {
    connectEpoch++
    const client = activeClient
    activeClient = null
    status.value = 'idle'
    error.value = null
    resetSessionState()
    if (!client) return
    try {
      void client.shutdown()
    } catch {
      // Already closed — nothing to do.
    }
  }

  /**
   * Drain the root subscription until the transport closes. Action envelopes
   * go through the reducer; the `root/session*` events update the imperative
   * session catalogue (they are protocol notifications, not state actions).
   */
  async function consumeRootChannel(client: AhpClient, sub: Subscription): Promise<void> {
    try {
      for await (const event of sub) {
        switch (event.type) {
          case 'action':
            applyEnvelope(event.params)
            break
          case 'sessionAdded':
            upsertSession(event.params.summary)
            break
          case 'sessionRemoved':
            removeSession(event.params.session)
            break
          case 'sessionSummaryChanged':
            patchSession(event.params.session, event.params.changes)
            break
          // `authRequired` (Phase 4) — nothing to do yet.
        }
      }
      // Iterator end = transport closed (host went away, tab slept, …).
      if (activeClient === client) {
        activeClient = null
        resetSessionState()
        status.value = 'idle'
        error.value = { origin: 'host', message: 'Connection to the host was closed.' }
      }
    } catch (e) {
      if (activeClient === client) {
        activeClient = null
        resetSessionState()
        status.value = 'error'
        error.value = describeError(e)
      }
    }
  }

  /** Apply one ordered envelope to the root state (idempotent by `serverSeq`). */
  function applyEnvelope(envelope: ActionEnvelope): void {
    if (envelope.serverSeq <= seenServerSeq.value) return
    if (envelope.rejectionReason) {
      trustError.value = { origin: 'host', message: envelope.rejectionReason }
      seenServerSeq.value = envelope.serverSeq
      return
    }
    rootState.value = rootReducer(rootState.value, envelope.action as RootAction)
    seenServerSeq.value = envelope.serverSeq
  }

  // ─── Working directories and trust ────────────────────────────────────────

  /** Names of the folders directly inside a host directory (`resourceList`). */
  async function listDirectory(uri: string): Promise<string[]> {
    const client = activeClient
    if (!client) throw new Error('listDirectory() requires an active connection')
    const result = await client.request('resourceList', { channel: ROOT_URI, uri })
    return result.entries
      .filter((e) => e.type === 'directory')
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b))
  }

  /** Trust or stop trusting one folder, by changing the host's `workspaceTrust`. */
  function setFolderTrust(uri: string, trusted: boolean): void {
    const trust = readWorkspaceTrust(rootState.value)
    if (!trust || !activeClient) return
    const others = trust.trustedUris.filter((t) => !sameFolder(t, uri))
    sendTrust({ ...trust, trustedUris: trusted ? [...others, uri] : others })
  }

  function sendTrust(trust: WorkspaceTrust): void {
    trustError.value = null
    try {
      activeClient?.dispatch(ROOT_URI, {
        // A `declare const enum` member, which `isolatedModules` cannot import.
        type: 'root/configChanged' as RootConfigChangedAction['type'],
        config: { [WORKSPACE_TRUST_KEY]: trust },
      })
    } catch (e) {
      trustError.value = describeError(e)
    }
  }

  // ─── Session catalogue (imperative cache, kept live by notifications) ─────

  /** Fetch the session catalogue (`root/listSessions`, paginated). */
  async function refreshSessions(): Promise<void> {
    const client = activeClient
    if (!client) return
    try {
      const items: SessionSummary[] = []
      let cursor: string | undefined
      for (let page = 0; page < 20; page++) {
        const result = await client.request('listSessions', {
          channel: ROOT_URI,
          limit: 100,
          cursor,
        })
        items.push(...result.items)
        cursor = result.nextCursor
        if (!cursor) break
      }
      sessions.value = sortSessions(items)
      sessionsLoaded.value = true
      sessionsError.value = null
    } catch (e) {
      sessionsError.value = describeError(e)
    }
  }

  /** Insert or replace a catalogue entry (`root/sessionAdded`). */
  function upsertSession(summary: SessionSummary): void {
    const next = sessions.value.filter((s) => s.resource !== summary.resource)
    next.push(summary)
    sessions.value = sortSessions(next)
  }

  /** Drop a catalogue entry (`root/sessionRemoved`) and its channel, if open. */
  function removeSession(uri: string): void {
    sessions.value = sessions.value.filter((s) => s.resource !== uri)
    closeSessionChannel(uri)
  }

  /** Merge a partial summary update (`root/sessionSummaryChanged`). */
  function patchSession(uri: string, changes: Partial<SessionSummary>): void {
    sessions.value = sortSessions(
      sessions.value.map((s) =>
        s.resource === uri
          ? // Identity fields are never carried in `changes` — keep them stable.
            { ...s, ...changes, resource: s.resource, provider: s.provider, createdAt: s.createdAt }
          : s,
      ),
    )
  }

  function sortSessions(list: SessionSummary[]): SessionSummary[] {
    return [...list].sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1))
  }

  /** Close every open session/chat channel and clear the catalogue cache. */
  function resetSessionState(): void {
    for (const channel of sessionChannels.values()) channel.close()
    sessionChannels.clear()
    for (const channel of chatChannels.values()) channel.close()
    chatChannels.clear()
    sessions.value = []
    sessionsLoaded.value = false
    sessionsError.value = null
  }

  function closeSessionChannel(uri: string): void {
    const channel = sessionChannels.get(uri)
    if (channel) {
      sessionChannels.delete(uri)
      channel.close()
    }
    try {
      void activeClient?.unsubscribe(uri)
    } catch {
      // Transport already gone — the local handle is closed either way.
    }
  }

  // ─── Session commands ─────────────────────────────────────────────────────

  /**
   * Create a session (`createSession`) on a client-chosen URI and return it.
   * The catalogue learns about the session via `root/sessionAdded`.
   */
  async function createSession(params: CreateSessionOptions = {}): Promise<string> {
    const client = activeClient
    if (!client) throw new Error('createSession() requires an active connection')
    const uri = `ahp-session:/${crypto.randomUUID()}`
    await client.request('createSession', {
      channel: uri,
      provider: params.provider,
      workingDirectories: params.workingDirectories,
    })
    return uri
  }

  /** Dispose a session (`disposeSession`). `root/sessionRemoved` follows. */
  async function disposeSession(uri: string): Promise<void> {
    const client = activeClient
    if (!client) throw new Error('disposeSession() requires an active connection')
    await client.request('disposeSession', { channel: uri })
    closeSessionChannel(uri)
  }

  /**
   * Open (or reuse) the channel projection for one session URI. The returned
   * store stays live until `closeSession()` or the connection drops.
   */
  function openSession(uri: string): SessionChannelStore {
    const existing = sessionChannels.get(uri)
    if (existing && existing.status.value !== 'closed') return existing
    const client = activeClient
    if (!client) throw new Error('openSession() requires an active connection')
    const channel = createSessionChannelStore(client, uri)
    sessionChannels.set(uri, channel)
    return channel
  }

  /** Close a session channel projection and release its subscription. */
  function closeSession(uri: string): void {
    closeSessionChannel(uri)
  }

  /**
   * Open (or reuse) the channel projection for one chat URI. The returned
   * store stays live until `closeChat()` or the connection drops.
   */
  function openChat(uri: string): ChatChannelStore {
    const existing = chatChannels.get(uri)
    if (existing && existing.status.value !== 'closed') return existing
    const client = activeClient
    if (!client) throw new Error('openChat() requires an active connection')
    const channel = createChatChannelStore(client, uri, clientId.value)
    chatChannels.set(uri, channel)
    return channel
  }

  /** Close a chat channel projection and release its subscription. */
  function closeChat(uri: string): void {
    const channel = chatChannels.get(uri)
    if (channel) {
      chatChannels.delete(uri)
      channel.close()
    }
    try {
      void activeClient?.unsubscribe(uri)
    } catch {
      // Transport already gone — the local handle is closed either way.
    }
  }

  return {
    status: computed(() => status.value),
    error: computed(() => error.value),
    hostUrl,
    clientId,
    initializeResult: computed(() => initializeResult.value),
    rootState: computed(() => rootState.value),
    seenServerSeq: computed(() => seenServerSeq.value),
    sessions: computed(() => sessions.value),
    sessionsLoaded: computed(() => sessionsLoaded.value),
    sessionsError: computed(() => sessionsError.value),
    supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    connect,
    disconnect,
    refreshSessions,
    createSession,
    disposeSession,
    listDirectory,
    trustError: computed(() => trustError.value),
    setFolderTrust,
    openSession,
    closeSession,
    openChat,
    closeChat,
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function normalizeUrl(raw: string): string | null {
  if (!raw) return null
  const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `ws://${raw}`
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return null
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

export function newClientId(): string {
  return `ahp-web-${crypto.randomUUID()}`
}

// ─── Store surface exposed to the UI layer ──────────────────────────────────

/** Options for `createSession()` — mirrors the `createSession` command. */
export interface CreateSessionOptions {
  /** Harness to use (`AgentInfo.provider`, e.g. `'claude'`); omit for the host default. */
  provider?: string
  /** Working directories granted tool access. */
  workingDirectories?: string[]
}

export interface AhpConnectionStore {
  status: ComputedRef<ConnectionStatus>
  /** Connection-level failure, with its provenance. */
  error: ComputedRef<DescribedError | null>
  hostUrl: Ref<string>
  clientId: Ref<string>
  initializeResult: ComputedRef<InitializeResult | null>
  rootState: ComputedRef<RootState>
  seenServerSeq: ComputedRef<number>
  /** Cached session catalogue (most recently modified first). */
  sessions: ComputedRef<SessionSummary[]>
  /** Whether the first `listSessions` fetch has completed. */
  sessionsLoaded: ComputedRef<boolean>
  sessionsError: ComputedRef<DescribedError | null>
  supportedProtocolVersions: readonly string[]
  connect: () => Promise<void>
  disconnect: () => void
  refreshSessions: () => Promise<void>
  createSession: (params?: CreateSessionOptions) => Promise<string>
  disposeSession: (uri: string) => Promise<void>
  listDirectory: (uri: string) => Promise<string[]>
  /** The last failure to change trust. */
  trustError: ComputedRef<DescribedError | null>
  setFolderTrust: (uri: string, trusted: boolean) => void
  /** Open (or reuse) a session channel projection. */
  openSession: (uri: string) => SessionChannelStore
  /** Close a session channel projection and release its subscription. */
  closeSession: (uri: string) => void
  /** Open (or reuse) a chat channel projection. */
  openChat: (uri: string) => ChatChannelStore
  /** Close a chat channel projection and release its subscription. */
  closeChat: (uri: string) => void
}
