/**
 * Minimal mock AHP host for local UI development.
 *
 * Speaks just enough Agent Host Protocol to exercise the client's Phase 1–3
 * flows:
 *
 *  - `initialize` (version negotiation + `ahp-root://` snapshot)
 *  - live `root/agentsChanged` / `root/activeSessionsChanged` envelopes
 *  - `root/listSessions` + `root/sessionAdded` / `root/sessionRemoved` /
 *    `root/sessionSummaryChanged` catalogue notifications
 *  - `createSession` / `disposeSession`
 *  - `ahp-session:/<uuid>` subscriptions: snapshot + live `session/*` action
 *    envelopes (ready, title, activity, chatAdded, inputNeededSet)
 *  - `ahp-chat:/<cid>` subscriptions: snapshot + live `chat/*` action
 *    envelopes; dispatched actions are echoed write-ahead and answered by a
 *    scripted agent (streamed markdown/reasoning deltas, tool calls, turn
 *    lifecycle); `fetchTurns` pages older turns in
 *
 * Chat state is maintained with the protocol's own `chatReducer`, so every
 * snapshot and envelope is exactly what a real host would produce.
 *
 * Run with: pnpm mock-host   (listens on ws://localhost:8765)
 */

import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { chatReducer, sessionReducer } from '@microsoft/agent-host-protocol'

const PORT = Number(process.env.PORT ?? 8765)
const ROOT = 'ahp-root://'

const agents = [
  {
    provider: 'claude',
    displayName: 'Claude Code',
    description: 'Anthropic coding agent with plan/edit tools and MCP support.',
    models: [
      {
        id: 'claude-sonnet-4-5',
        provider: 'anthropic',
        name: 'Claude Sonnet 4.5',
        maxContextWindow: 200000,
        maxOutputTokens: 64000,
        supportsVision: true,
        configSchema: {
          type: 'object',
          properties: {
            thinking: {
              type: 'string',
              title: 'Thinking level',
              description: 'How much deliberation to spend before answering.',
              enum: ['low', 'medium', 'high'],
              enumLabels: ['Low', 'Medium', 'High'],
              default: 'medium',
            },
            temperature: {
              type: 'number',
              title: 'Temperature',
              description: 'Sampling temperature (0–2).',
              default: 1,
            },
            appendNotes: {
              type: 'boolean',
              title: 'Append working notes',
              description: 'Include a working-notes section in responses.',
              default: false,
            },
          },
          required: ['thinking'],
        },
      },
      {
        id: 'claude-opus-4-1',
        provider: 'anthropic',
        name: 'Claude Opus 4.1',
        maxContextWindow: 200000,
        maxOutputTokens: 32000,
        supportsVision: true,
        policyState: 'enabled',
      },
      {
        id: 'claude-haiku-4',
        provider: 'anthropic',
        name: 'Claude Haiku 4',
        maxContextWindow: 200000,
        maxOutputTokens: 8192,
      },
    ],
    capabilities: { multipleChats: { fork: true }, multipleWorkingDirectories: {} },
  },
  {
    provider: 'pi',
    displayName: 'pi',
    description: 'Minimal coding harness driven over the Agent Host Protocol.',
    models: [
      {
        id: 'gpt-5',
        provider: 'openai',
        name: 'GPT-5',
        maxContextWindow: 400000,
        supportsVision: true,
        policyState: 'unconfigured',
      },
      {
        id: 'qwen3-coder',
        provider: 'custom',
        name: 'Qwen3 Coder',
        maxContextWindow: 262144,
        maxOutputTokens: 65536,
      },
    ],
    protectedResources: [{ resource: 'https://api.github.com' }],
    capabilities: {
      multipleChats: { fork: true, sideChat: true },
      multipleWorkingDirectories: { immutablePrimary: true },
    },
  },
]

// Arrives live via `root/agentsChanged` to demo the reducer path.
const lateAgent = {
  provider: 'copilot',
  displayName: 'GitHub Copilot',
  description: 'Advertised live via root/agentsChanged — rendered without a reload.',
  models: [
    {
      id: 'gpt-5-mini',
      provider: 'github',
      name: 'GPT-5 mini',
      maxContextWindow: 128000,
      supportsVision: true,
    },
  ],
  capabilities: { multipleChats: {} },
}

// Host-wide config. `workspaceTrust` follows VS Code's agent host.
let rootConfig = {
  schema: {
    type: 'object',
    properties: { workspaceTrust: { type: 'object', title: 'Workspace Trust' } },
  },
  values: {},
}

// A tiny directory tree for `resourceList`.
const folders = {
  'file:///': ['workspace'],
  'file:///workspace': ['app', 'docs', 'packages'],
  'file:///workspace/app': ['src'],
  'file:///workspace/app/src': [],
  'file:///workspace/docs': [],
  'file:///workspace/packages': [],
}

// ─── Session catalogue (Phase 2) ────────────────────────────────────────────
//
// SessionStatus bitset: Idle=1, Error=2, InProgress=8, InputNeeded=24,
// IsRead=32, IsArchived=64 — always combined with bitwise OR.

const sessions = new Map() // uri -> { summary, state }

// ─── Chat channels (Phase 3) ────────────────────────────────────────────────
//
// One `ChatState` per `ahp-chat:/<cid>`, maintained by replaying every action
// through the protocol's `chatReducer`. `sim` holds the scripted agent's
// pending timers per turn so cancels can stop them.

const chats = new Map() // uri -> { state, session, sim: Map<turnId, Set<Timeout>> }

const userMsg = (text, extra) => ({ text, origin: { kind: 'user' }, ...extra })
const mdPart = (id, content) => ({ kind: 'markdown', id, content })
const reasonPart = (id, content) => ({ kind: 'reasoning', id, content })
const toolPart = (toolCall) => ({ kind: 'toolCall', toolCall })
const inputPart = (request) => ({ kind: 'inputRequest', request })

/** Elicitation fixture shared by the turn part and the session inputNeeded roll-up. */
const confirmationRequest = {
  id: 'req-1',
  message: 'How should I apply the fix?',
  questions: [
    {
      id: 'branch',
      kind: 'text',
      title: 'Target branch',
      message: 'Which branch should receive the fix?',
      required: true,
      defaultValue: 'main',
    },
    {
      id: 'strategy',
      kind: 'single-select',
      title: 'Strategy',
      message: 'Pick a fix strategy.',
      required: true,
      options: [
        {
          id: 'await',
          label: 'Await fixture readiness',
          description: 'Explicitly await fixtures in the test setup.',
          recommended: true,
        },
        { id: 'retry', label: 'Add retries', description: 'Retry flaky assertions up to 3 times.' },
      ],
    },
    {
      id: 'notify',
      kind: 'boolean',
      title: 'Notify reviewer',
      message: 'Notify the reviewer when the fix lands?',
      defaultValue: true,
    },
    {
      id: 'reviewers',
      kind: 'multi-select',
      title: 'Reviewers',
      message: 'Who should review the change?',
      options: [
        { id: 'alice', label: 'Alice' },
        { id: 'bob', label: 'Bob' },
      ],
    },
  ],
}

/** `ChatSummary` projection of a `ChatState` (kept consistent by seedChats). */
function chatSummary(state) {
  const { resource, title, status, activity, modifiedAt } = state
  return { resource, title, status, ...(activity ? { activity } : {}), modifiedAt }
}

/** Register a chat state under its session and return its summary. */
function registerChat(session, state) {
  chats.set(state.resource, { state, session, sim: new Map() })
  return chatSummary(state)
}

/** Chat states get created on demand (e.g. `session/chatAdded` demos). */
function ensureChat(session, resource) {
  const existing = chats.get(resource)
  if (existing) return existing
  const nowIso = new Date().toISOString()
  const entry = {
    state: {
      resource,
      title: 'New chat',
      status: 1,
      modifiedAt: nowIso,
      turns: [],
    },
    session,
    sim: new Map(),
  }
  chats.set(resource, entry)
  return entry
}

function addSession({
  uri,
  title,
  provider,
  status,
  activity,
  createdAt,
  modifiedAt,
  workingDirectories,
  project,
  changes,
  lifecycle = 'ready',
  chats = [],
  defaultChat,
  inputNeeded = [],
  activeClients = [],
  serverTools = [],
  customizations = [],
  creationError,
}) {
  sessions.set(uri, {
    summary: {
      resource: uri,
      provider,
      title,
      status,
      ...(activity ? { activity } : {}),
      createdAt,
      modifiedAt,
      ...(workingDirectories ? { workingDirectories } : {}),
      ...(project ? { project } : {}),
      ...(changes ? { changes } : {}),
    },
    state: {
      provider,
      title,
      status,
      ...(activity ? { activity } : {}),
      ...(workingDirectories ? { workingDirectories } : {}),
      ...(project ? { project } : {}),
      lifecycle,
      chats,
      defaultChat,
      inputNeeded,
      activeClients,
      serverTools,
      customizations,
      ...(creationError ? { creationError } : {}),
    },
  })
}

function seedSessions() {
  const now = Date.now()
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString()

  addSession({
    uri: 'ahp-session:/mock-1',
    title: 'Refactor auth middleware',
    provider: 'claude',
    status: 8 | 32, // InProgress | IsRead
    activity: 'Running the test suite',
    createdAt: iso(-2 * 3600e3),
    modifiedAt: iso(-60e3),
    workingDirectories: ['file:///workspace/app'],
    project: { uri: 'file:///workspace', displayName: 'workspace' },
    changes: { additions: 128, deletions: 34, files: 7 },
    serverTools: [
      { name: 'read_file', title: 'Read file', description: 'Read a file from the workspace.' },
      { name: 'apply_patch', title: 'Apply patch' },
    ],
    chats: [
      {
        resource: 'ahp-chat:/mock-1-main',
        title: 'Main',
        status: 8 | 32,
        activity: 'Streaming a response…',
        modifiedAt: iso(-60e3),
      },
      {
        resource: 'ahp-chat:/mock-1-side',
        title: 'Side: test plan',
        status: 1 | 32,
        modifiedAt: iso(-30 * 60e3),
      },
    ],
    defaultChat: 'ahp-chat:/mock-1-main',
    activeClients: [{ clientId: 'vscode', displayName: 'VS Code', tools: [] }],
    customizations: [
      {
        id: 'cx-workspace',
        uri: 'file:///workspace/.ahp',
        name: 'workspace plugin',
        type: 'plugin',
        version: '1.2.0',
        children: [
          {
            id: 'cx-plan',
            uri: 'file:///workspace/.ahp/agents/plan.md',
            name: 'Plan',
            type: 'agent',
            description: 'Design-first mode — plans before editing.',
            enabled: true,
          },
          {
            id: 'cx-execute',
            uri: 'file:///workspace/.ahp/agents/execute.md',
            name: 'Execute',
            type: 'agent',
            description: 'Implementation mode.',
            model: 'claude-sonnet-4-5',
          },
          {
            id: 'cx-review',
            uri: 'file:///workspace/.ahp/agents/review.md',
            name: 'Reviewer',
            type: 'agent',
            description: 'Internal sub-agent — not user-selectable.',
            disableModelInvocation: true,
            disableUserInvocation: true,
          },
          {
            id: 'cx-skill-test',
            uri: 'file:///workspace/.ahp/skills/test-plan',
            name: 'Test plan',
            type: 'skill',
            enabled: false,
          },
          {
            id: 'cx-rule-style',
            uri: 'file:///workspace/.ahp/rules/style.md',
            name: 'House style',
            type: 'rule',
          },
        ],
      },
      {
        id: 'cx-hooks',
        uri: 'file:///workspace/.ahp/hooks',
        name: 'hooks directory',
        type: 'directory',
        contents: 'hook',
        writable: true,
        enabled: true,
        children: [
          {
            id: 'cx-hook-ci',
            uri: 'file:///workspace/.ahp/hooks/ci.yml',
            name: 'CI on save',
            type: 'hook',
          },
        ],
      },
      {
        id: 'cx-files-mcp',
        uri: 'file:///workspace/.ahp/mcp/files.json',
        name: 'files MCP server',
        type: 'mcpServer',
        enablement: [
          { kind: 'session', enabled: true },
          { kind: 'global', enabled: false },
        ],
      },
    ],
  })

  addSession({
    uri: 'ahp-session:/mock-2',
    title: 'Fix flaky integration test',
    provider: 'pi',
    status: 24 | 32, // InputNeeded | IsRead
    activity: 'Waiting for tool confirmation',
    createdAt: iso(-5 * 3600e3),
    modifiedAt: iso(-20 * 60e3),
    changes: { additions: 41, deletions: 12, files: 3 },
    chats: [
      {
        resource: 'ahp-chat:/mock-2-main',
        title: 'Main',
        status: 24 | 32,
        activity: 'Waiting for tool confirmation…',
        modifiedAt: iso(-20 * 60e3),
      },
    ],
    defaultChat: 'ahp-chat:/mock-2-main',
    inputNeeded: [
      {
        id: 'in-mock-2-2',
        chat: 'ahp-chat:/mock-2-main',
        kind: 'chatInput',
        request: confirmationRequest,
      },
      {
        id: 'in-mock-2-1',
        chat: 'ahp-chat:/mock-2-main',
        kind: 'toolConfirmation',
        turnId: 'turn-12',
        toolCall: {
          toolCallId: 'tc-1',
          toolName: 'apply_patch',
          displayName: 'Apply patch',
          intention: 'Patch the integration test to await fixture setup',
          invocationMessage: 'Patching 3 files',
          status: 'pending-confirmation',
        },
      },
    ],
  })

  addSession({
    uri: 'ahp-session:/mock-3',
    title: 'Explore repo structure',
    provider: 'claude',
    status: 1, // Idle (unread)
    createdAt: iso(-3 * 3600e3),
    modifiedAt: iso(-3 * 3600e3),
    chats: [
      { resource: 'ahp-chat:/mock-3-main', title: 'Main', status: 1, modifiedAt: iso(-3 * 3600e3) },
    ],
    defaultChat: 'ahp-chat:/mock-3-main',
  })

  addSession({
    uri: 'ahp-session:/mock-4',
    title: 'Prototype diff viewer',
    provider: 'pi',
    status: 1 | 32 | 64, // Idle | IsRead | IsArchived
    createdAt: iso(-2 * 86400e3),
    modifiedAt: iso(-2 * 86400e3),
    changes: { additions: 512, deletions: 96, files: 14 },
    chats: [
      {
        resource: 'ahp-chat:/mock-4-main',
        title: 'Main',
        status: 1 | 32 | 64,
        modifiedAt: iso(-2 * 86400e3),
      },
    ],
    defaultChat: 'ahp-chat:/mock-4-main',
  })

  addSession({
    uri: 'ahp-session:/mock-5',
    title: 'Bootstrap provider SDK',
    provider: 'claude',
    status: 2 | 32, // Error | IsRead
    createdAt: iso(-86400e3),
    modifiedAt: iso(-86400e3),
    lifecycle: 'failed',
    creationError: {
      errorType: 'ProviderBootstrapError',
      message: 'Provider SDK download failed: network unreachable',
    },
    chats: [],
  })
}

seedSessions()

/** Transcript + live-turn seeds for the sessions above. */
function seedChats() {
  const now = Date.now()
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString()

  registerChat('ahp-session:/mock-1', {
    resource: 'ahp-chat:/mock-1-main',
    title: 'Main',
    status: 8 | 32,
    activity: 'Streaming a response…',
    modifiedAt: iso(-60e3),
    turns: [
      {
        id: 'turn-1',
        startedAt: iso(-3600e3),
        duration: 4210,
        message: userMsg('Refactor the auth middleware onto the new session store.', {
          model: { id: 'claude-sonnet-4-5', config: { thinking: 'high' } },
          agent: { uri: 'file:///workspace/.ahp/agents/plan.md' },
        }),
        responseParts: [
          reasonPart(
            'r-1',
            'The middleware still keeps its own token cache. Moving it onto the session store removes the expiry duplication.',
          ),
          mdPart(
            'm-1',
            'Refactored the middleware onto the session store:\n\n- Replaced the local token cache with `sessionStore`\n- Unified expiry handling\n- Dropped the stale refresh timer\n\n```ts\nconst session = store.get(token)\nif (!session) return unauthorized()\n```\n',
          ),
          toolPart({
            toolCallId: 'tc-100',
            toolName: 'apply_patch',
            displayName: 'Apply patch',
            intention: 'Move the middleware onto the session store',
            invocationMessage: 'Patching auth/middleware.ts',
            toolInput: '*** Begin Patch\n*** Update File: src/auth/middleware.ts',
            confirmed: 'not-needed',
            status: 'completed',
            success: true,
            pastTenseMessage: 'Patched 2 files (+48 −21)',
            content: [
              {
                type: 'fileEdit',
                before: { uri: 'file:///workspace/app/src/auth/middleware.ts' },
                after: { uri: 'file:///workspace/app/src/auth/middleware.ts' },
                diff: { added: 32, removed: 21 },
              },
            ],
          }),
        ],
        usage: { inputTokens: 2100, outputTokens: 640, model: 'claude-sonnet-4-5' },
        state: 'complete',
      },
    ],
    activeTurn: {
      id: 'turn-2',
      startedAt: iso(-30e3),
      message: userMsg('Also tighten the error handling while you are in there.'),
      responseParts: [
        reasonPart('r-2', 'Look for the three call sites that swallow session lookup failures.'),
        mdPart(
          'm-2',
          'Tightening error handling around the session lookup — I will make the failure modes explicit instead of falling through to `unauthorized()`.',
        ),
      ],
    },
  })

  registerChat('ahp-session:/mock-1', {
    resource: 'ahp-chat:/mock-1-side',
    title: 'Side: test plan',
    status: 2 | 32,
    modifiedAt: iso(-30 * 60e3),
    turns: [
      {
        id: 'turn-s1',
        startedAt: iso(-1800e3),
        duration: 1240,
        message: userMsg('Draft a test plan for the middleware changes.'),
        responseParts: [
          mdPart('m-s1', 'I started drafting the plan, then the harness went away.'),
          {
            kind: 'error',
            error: {
              errorType: 'HarnessCrash',
              message: 'The harness exited unexpectedly (code 137).',
            },
            resumable: true,
          },
        ],
        state: 'error',
      },
    ],
  })

  registerChat('ahp-session:/mock-2', {
    resource: 'ahp-chat:/mock-2-main',
    title: 'Main',
    status: 24 | 32,
    activity: 'Waiting for tool confirmation…',
    modifiedAt: iso(-20 * 60e3),
    turns: [],
    activeTurn: {
      id: 'turn-12',
      startedAt: iso(-21 * 60e3),
      message: userMsg('Fix the flaky integration test in payments.'),
      responseParts: [
        mdPart(
          'm-2a',
          'The flakiness comes from the fixture setup racing the first request. I want to await fixture readiness in the test.',
        ),
        toolPart({
          toolCallId: 'tc-1',
          toolName: 'apply_patch',
          displayName: 'Apply patch',
          intention: 'Patch the integration test to await fixture setup',
          invocationMessage: 'Patching 3 files',
          toolInput: '*** Begin Patch\n*** Update File: tests/payments.test.ts',
          status: 'pending-confirmation',
          confirmationTitle: 'Apply patch to the integration test?',
          riskAssessment: {
            kind: 'judge',
            status: 'complete',
            reason: 'Touches only test files.',
            safety: 0.98,
          },
          editable: true,
          options: [
            { id: 'approve', label: 'Approve', kind: 'approve' },
            { id: 'deny', label: 'Deny', kind: 'deny' },
          ],
        }),
        toolPart({
          toolCallId: 'tc-3',
          toolName: 'run_tests',
          displayName: 'Run tests',
          intention: 'Verify the patched integration test passes',
          invocationMessage: 'Running payments test suite',
          toolInput: 'pnpm test tests/payments.test.ts',
          status: 'pending-result-confirmation',
          confirmed: 'user-action',
          success: true,
          pastTenseMessage: 'Tests passed (42 examples, 0 failures)',
          content: [{ type: 'text', text: 'PASS tests/payments.test.ts\n42 passing' }],
        }),
        inputPart(confirmationRequest),
      ],
    },
  })

  registerChat('ahp-session:/mock-3', {
    resource: 'ahp-chat:/mock-3-main',
    title: 'Main',
    status: 1,
    modifiedAt: iso(-3 * 3600e3),
    turnsNextCursor: 'cursor-older-1',
    turns: [
      {
        id: 'turn-3a',
        startedAt: iso(-4 * 3600e3),
        duration: 2100,
        message: userMsg('Map out the top-level directories and their purposes.'),
        responseParts: [
          mdPart(
            'm-3a',
            'Top-level layout:\n\n- `app/` — the workspace root\n- `packages/` — shared libraries\n- `docs/` — design notes\n',
          ),
        ],
        usage: { inputTokens: 300, outputTokens: 120, model: 'claude-haiku-4' },
        state: 'complete',
      },
      {
        id: 'turn-3b',
        startedAt: iso(-3.5 * 3600e3),
        duration: 1500,
        message: userMsg('Which package owns the protocol client?'),
        responseParts: [
          mdPart('m-3b', '`packages/protocol-client` wraps the AHP transport.'),
        ],
        usage: { inputTokens: 180, outputTokens: 60, model: 'claude-haiku-4' },
        state: 'complete',
      },
    ],
  })

  registerChat('ahp-session:/mock-4', {
    resource: 'ahp-chat:/mock-4-main',
    title: 'Main',
    status: 1 | 32 | 64,
    interactivity: 'read-only',
    modifiedAt: iso(-2 * 86400e3),
    turns: [
      {
        id: 'turn-4a',
        startedAt: iso(-2 * 86400e3),
        duration: 3300,
        message: userMsg('Sketch the diff viewer component tree.'),
        responseParts: [
          mdPart('m-4a', 'Component tree: `DiffViewer` → `HunkList` → `HunkRow` → `LinePair`.'),
        ],
        usage: { inputTokens: 240, outputTokens: 90, model: 'gpt-5' },
        state: 'complete',
      },
    ],
  })

  // Keep the session chats catalogs consistent with the chat states above.
  for (const chat of chats.values()) {
    const entry = sessions.get(chat.session)
    if (!entry) continue
    entry.state = {
      ...entry.state,
      chats: entry.state.chats.map((c) =>
        c.resource === chat.state.resource ? chatSummary(chat.state) : c,
      ),
    }
  }
}

seedChats()

function summariesByModifiedAt() {
  return [...sessions.values()]
    .map((s) => s.summary)
    .sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1))
}

function activeSessionCount() {
  return [...sessions.values()].filter((s) => s.summary.status & 8).length
}

// ─── Wire helpers ───────────────────────────────────────────────────────────

const connections = new Set()

function send(ws, message) {
  ws.send(JSON.stringify(message))
}

function reply(conn, id, result) {
  send(conn.ws, { jsonrpc: '2.0', id, result })
}

function replyError(conn, id, code, message) {
  send(conn.ws, { jsonrpc: '2.0', id, error: { code, message } })
}

function notify(conn, method, params) {
  send(conn.ws, { jsonrpc: '2.0', method, params })
}

function notifyAll(method, params) {
  for (const conn of connections) notify(conn, method, params)
}

/** Action envelopes share one per-connection write-ahead `serverSeq` counter. */
function notifyAction(conn, channel, action, origin) {
  conn.seq += 1
  send(conn.ws, {
    jsonrpc: '2.0',
    method: 'action',
    params: {
      channel,
      serverSeq: conn.seq,
      action,
      ...(origin ? { origin } : {}),
    },
  })
}

function notifyActionAll(channel, action, origin) {
  for (const conn of connections) notifyAction(conn, channel, action, origin)
}

function later(conn, ms, fn) {
  const timer = setTimeout(() => {
    conn.timers.delete(timer)
    fn()
  }, ms)
  conn.timers.add(timer)
}

/** Merge summary changes, mirror the shared metadata into state, broadcast. */
function mutateSummary(uri, changes) {
  const entry = sessions.get(uri)
  if (!entry) return
  entry.summary = { ...entry.summary, ...changes }
  const { title, status, activity } = changes
  entry.state = {
    ...entry.state,
    ...(title !== undefined ? { title } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(activity !== undefined ? { activity } : {}),
  }
  notifyAll('root/sessionSummaryChanged', { channel: ROOT, session: uri, changes })
}

// ─── Chat channel state + scripted agent (Phase 3) ──────────────────────────

/**
 * Apply one chat action through the protocol's `chatReducer` and echo it to
 * every connection as an ordered envelope. `origin` identifies the dispatching
 * client for write-ahead reconcilation; server-initiated actions omit it.
 */
function applyChat(chatUri, action, origin) {
  const chat = chats.get(chatUri)
  if (!chat) return
  chat.state = chatReducer(chat.state, action)
  notifyActionAll(chatUri, action, origin)
  mirrorChatSummary(chatUri)
}

/**
 * Mirror the chat's denormalized summary fields into the parent session
 * (`session/chatUpdated` + `root/sessionSummaryChanged`) whenever they moved.
 * `activity: null` clears the field — omitted fields mean "unchanged".
 */
function mirrorChatSummary(chatUri) {
  const chat = chats.get(chatUri)
  if (!chat) return
  const entry = sessions.get(chat.session)
  if (!entry) return
  const summary = chatSummary(chat.state)
  const current = entry.state.chats.find((c) => c.resource === chatUri)
  if (
    current &&
    current.status === summary.status &&
    current.title === summary.title &&
    current.activity === summary.activity &&
    current.modifiedAt === summary.modifiedAt
  ) {
    return
  }
  entry.state = {
    ...entry.state,
    chats: entry.state.chats.map((c) => (c.resource === chatUri ? summary : c)),
  }
  const changes = {
    title: summary.title,
    status: summary.status,
    modifiedAt: summary.modifiedAt,
    activity: summary.activity ?? null,
  }
  notifyActionAll(chat.session, { type: 'session/chatUpdated', chat: chatUri, changes })
  mutateSummary(chat.session, {
    status: changes.status,
    modifiedAt: changes.modifiedAt,
    activity: changes.activity,
  })
}

function sessionForChat(chatUri) {
  for (const [sessionUri, entry] of sessions) {
    if (entry.state.chats.some((c) => c.resource === chatUri)) return sessionUri
  }
  return ''
}

// ─── Scripted agent ─────────────────────────────────────────────────────────
//
// Streams a plausible response into a turn: reasoning + markdown deltas, a
// tool-call lifecycle, usage, then `chat/turnComplete`. Timers are tracked per
// turn so `chat/turnCancelled` can stop the script.

function turnTimers(chat, turnId) {
  let timers = chat.sim.get(turnId)
  if (!timers) {
    timers = new Set()
    chat.sim.set(turnId, timers)
  }
  return timers
}

function streamChunks(later, startMs, text, size, emit) {
  let offset = 0
  let step = 0
  while (offset < text.length) {
    const chunk = text.slice(offset, offset + size)
    later(startMs + step * 180, () => emit(chunk))
    offset += size
    step += 1
  }
}

function respondToTurn(chatUri, turnId, messageText) {
  const chat = chats.get(chatUri)
  if (!chat) return
  const timers = turnTimers(chat, turnId)
  const later = (ms, fn) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      fn()
    }, ms)
    timers.add(timer)
  }

  applyChat(chatUri, { type: 'chat/activityChanged', activity: 'Thinking…' })

  const reasonId = randomUUID()
  const mdId = randomUUID()
  const tcId = randomUUID()

  later(500, () =>
    applyChat(chatUri, { type: 'chat/responsePart', turnId, part: reasonPart(reasonId, '') }),
  )
  streamChunks(
    later,
    700,
    'Let me think this through: look at the workspace, decide where the change belongs, then apply it.',
    26,
    (chunk) => applyChat(chatUri, { type: 'chat/reasoning', turnId, partId: reasonId, content: chunk }),
  )

  later(1500, () =>
    applyChat(chatUri, { type: 'chat/responsePart', turnId, part: mdPart(mdId, '') }),
  )
  streamChunks(
    later,
    1700,
    `### On it\n\nYou said: **${messageText}**\n\n1. Inspected the workspace\n2. Planned the change\n3. Applied it\n\n\`\`\`ts\nconst answer = 42\n\`\`\`\n\nWant me to adjust anything?`,
    24,
    (chunk) => applyChat(chatUri, { type: 'chat/delta', turnId, partId: mdId, content: chunk }),
  )

  later(2600, () =>
    applyChat(chatUri, {
      type: 'chat/toolCallStart',
      turnId,
      toolCallId: tcId,
      toolName: 'read_file',
      displayName: 'Read file',
      intention: 'Inspect the module before editing',
    }),
  )
  later(2800, () =>
    applyChat(chatUri, { type: 'chat/toolCallDelta', turnId, toolCallId: tcId, content: '{"path":' }),
  )
  later(3000, () =>
    applyChat(chatUri, {
      type: 'chat/toolCallDelta',
      turnId,
      toolCallId: tcId,
      content: '"src/index.ts"}',
    }),
  )
  later(3200, () =>
    applyChat(chatUri, {
      type: 'chat/toolCallReady',
      turnId,
      toolCallId: tcId,
      invocationMessage: 'Reading src/index.ts',
      toolInput: '{"path":"src/index.ts"}',
      confirmed: 'not-needed',
    }),
  )
  later(3900, () =>
    applyChat(chatUri, {
      type: 'chat/toolCallComplete',
      turnId,
      toolCallId: tcId,
      result: {
        success: true,
        pastTenseMessage: 'Read src/index.ts',
        content: [{ type: 'text', text: 'export const answer = 42' }],
      },
    }),
  )

  later(4100, () =>
    applyChat(chatUri, {
      type: 'chat/usage',
      turnId,
      usage: { inputTokens: 512, outputTokens: 96, model: 'claude-sonnet-4-5' },
    }),
  )
  later(4300, () => {
    applyChat(chatUri, {
      type: 'chat/turnComplete',
      turnId,
      duration: Math.max(0, Date.now() - Date.parse(chat.state.activeTurn?.startedAt ?? new Date().toISOString())),
    })
    applyChat(chatUri, { type: 'chat/activityChanged' })
    chat.sim.delete(turnId)
    consumeQueued(chatUri)
  })
}

/** Server-initiated turn (queued message consumption). */
function startSimulatedTurn(chatUri, message, extra = {}) {
  const chat = chats.get(chatUri)
  if (!chat) return
  const turnId = randomUUID()
  applyChat(chatUri, {
    type: 'chat/turnStarted',
    turnId,
    startedAt: new Date().toISOString(),
    message,
    ...extra,
  })
  respondToTurn(chatUri, turnId, message.text)
}

function consumeQueued(chatUri) {
  const chat = chats.get(chatUri)
  const next = chat?.state.queuedMessages?.[0]
  if (!chat || !next) return
  applyChat(chatUri, { type: 'chat/pendingMessageRemoved', kind: 'queued', id: next.id })
  startSimulatedTurn(chatUri, next.message, { queuedMessageId: next.id })
}

function stopSim(chat, turnId) {
  for (const timer of chat.sim.get(turnId) ?? []) clearTimeout(timer)
  chat.sim.delete(turnId)
}

/** React to a dispatched chat action (the echo has already been applied). */
function simulate(chatUri, action) {
  const chat = chats.get(chatUri)
  if (!chat) return

  switch (action.type) {
    case 'chat/turnStarted':
      // Client-started turn: stream the scripted response into it.
      respondToTurn(chatUri, action.turnId, action.message.text)
      return

    case 'chat/turnCancelled':
      stopSim(chat, action.turnId)
      // The turn is over either way — a queued message may start now.
      consumeQueued(chatUri)
      return

    case 'chat/turnResume': {
      // The reducer reopened the errored turn — continue where it stopped.
      const active = chat.state.activeTurn
      if (!active) return
      const timers = turnTimers(chat, active.id)
      const later = (ms, fn) => {
        const timer = setTimeout(() => {
          timers.delete(timer)
          fn()
        }, ms)
        timers.add(timer)
      }
      const mdId = randomUUID()
      later(400, () =>
        applyChat(chatUri, { type: 'chat/responsePart', turnId: active.id, part: mdPart(mdId, '') }),
      )
      streamChunks(
        later,
        600,
        'Resuming — the harness is back. Continuing the test plan:\n\n- Cover the expired-token path\n- Cover concurrent refresh\n',
        24,
        (chunk) => applyChat(chatUri, { type: 'chat/delta', turnId: active.id, partId: mdId, content: chunk }),
      )
      later(2400, () => {
        applyChat(chatUri, {
          type: 'chat/turnComplete',
          turnId: active.id,
          duration: Math.max(0, Date.now() - Date.parse(active.startedAt)),
        })
        chat.sim.delete(active.id)
        consumeQueued(chatUri)
      })
      return
    }

    case 'chat/toolCallConfirmed':
      if (action.approved) {
        // The tool executes host-side; finish with a result asking for review.
        setTimeout(() => {
          applyChat(chatUri, {
            type: 'chat/toolCallComplete',
            turnId: action.turnId,
            toolCallId: action.toolCallId,
            result: {
              success: true,
              pastTenseMessage: 'Patched 3 files (+48 −21)',
              content: [{ type: 'text', text: 'Applied the patch to 3 files.' }],
            },
            requiresResultConfirmation: true,
          })
        }, 1200)
      }
      return

    case 'chat/toolCallResultConfirmed':
      return // reducer finalizes the tool call (completed / result-denied)

    case 'chat/inputAnswerChanged':
      return // echo already applied the draft

    case 'chat/inputCompleted': {
      // Acknowledge the submission in the transcript.
      const running = chat.state.activeTurn
      if (!running) return
      const summary = action.response === 'accept' ? 'Recorded your answers.' : `Request ${action.response}.`
      applyChat(chatUri, {
        type: 'chat/responsePart',
        turnId: running.id,
        part: mdPart(`ack-${action.requestId}`, `\n\n> ${summary}\n`),
      })
      return
    }

    case 'chat/pendingMessageSet':
      if (action.kind === 'steering' && chat.state.activeTurn) {
        // The host injects steering into the running turn and clears it.
        setTimeout(() => {
          const running = chat.state.activeTurn
          if (!running) return
          const part = running.responseParts.find((p) => p.kind === 'markdown')
          if (part) {
            applyChat(chatUri, {
              type: 'chat/delta',
              turnId: running.id,
              partId: part.id,
              content: `\n\n> Steering: ${action.message.text}\n`,
            })
          }
          applyChat(chatUri, { type: 'chat/pendingMessageRemoved', kind: 'steering', id: action.id })
        }, 600)
      } else if (action.kind === 'queued' && !chat.state.activeTurn) {
        // Queued while idle: consumed immediately as its own turn.
        setTimeout(() => consumeQueued(chatUri), 200)
      }
      return

    default:
      return
  }
}

/** Client write-ahead dispatch: echo it (reducer-applied) and react. */
function handleDispatchAction(conn, msg) {
  const { channel, clientSeq, action } = msg.params ?? {}
  if (!channel || !action) return
  const origin = { clientId: conn.clientId, clientSeq }

  if (channel === ROOT && action.type === 'root/configChanged') {
    rootConfig = { ...rootConfig, values: { ...rootConfig.values, ...action.config } }
    console.log('[mock-host] root config', JSON.stringify(rootConfig.values))
    notifyActionAll(ROOT, action, origin)
    return
  }

  const chat = chats.get(channel)
  if (chat) {
    applyChat(channel, action, origin)
    simulate(channel, action)
    return
  }

  // Session-channel actions (e.g. `session/customizationToggled`,
  // `session/isReadChanged`) — echo, then mirror shared metadata to the
  // catalogue summary so list-row views (read flag, activity) stay live.
  const entry = sessions.get(channel)
  if (entry) {
    entry.state = sessionReducer(entry.state, action)
    notifyActionAll(channel, action, origin)
    mirrorSessionSummary(channel)
  }
}

/**
 * Mirror the session state's shared metadata (title/status/activity) into its
 * catalogue summary and broadcast `root/sessionSummaryChanged` — the mirror
 * fields move on session actions, not only via `mutateSummary`.
 */
function mirrorSessionSummary(uri) {
  const entry = sessions.get(uri)
  if (!entry) return
  const { title, status, activity } = entry.state
  const changes = {}
  if (entry.summary.title !== title) changes.title = title
  if (entry.summary.status !== status) changes.status = status
  const nextActivity = activity ?? null
  if ((entry.summary.activity ?? null) !== nextActivity) changes.activity = nextActivity
  if (!Object.keys(changes).length) return
  entry.summary = { ...entry.summary, ...changes }
  notifyAll('root/sessionSummaryChanged', { channel: ROOT, session: uri, changes })
}

// ─── Command handlers ───────────────────────────────────────────────────────

function handleInitialize(conn, msg) {
  const requested = msg.params?.protocolVersions ?? []
  conn.clientId = msg.params?.clientId ?? 'unknown-client'
  reply(conn, msg.id, {
    protocolVersion: requested[0] ?? '0.9.0',
    serverSeq: conn.seq,
    serverInfo: { name: 'mock-ahp-host', version: '0.2.0', title: 'Mock AHP Host' },
    snapshots: [
      { resource: ROOT, state: { agents, activeSessions: activeSessionCount(), config: rootConfig }, fromSeq: conn.seq },
    ],
    defaultDirectory: 'file:///workspace',
    completionTriggerCharacters: ['@', '/'],
    terminalCommandPrefix: '!',
    automations: { create: {}, runCancellation: {}, runHistoryLimit: 20 },
  })

  // Live catalogue updates a few seconds in — exercises ordered envelopes.
  later(conn, 4000, () => {
    notifyAction(conn, ROOT, { type: 'root/agentsChanged', agents: [...agents, lateAgent] })
    notifyAction(conn, ROOT, {
      type: 'root/activeSessionsChanged',
      activeSessions: activeSessionCount(),
    })
  })
}

function handleListSessions(conn, msg) {
  reply(conn, msg.id, { items: summariesByModifiedAt() })
}

function handleCreateSession(conn, msg) {
  const uri = msg.params?.channel
  if (!uri) return replyError(conn, msg.id, -32602, 'Missing session URI')
  if (sessions.has(uri)) return replyError(conn, msg.id, -32003, 'Session already exists')

  const nowIso = new Date().toISOString()
  const chatUri = `ahp-chat:/${randomUUID()}`
  addSession({
    uri,
    title: 'New session',
    provider: msg.params.provider ?? 'claude',
    status: 1, // Idle
    createdAt: nowIso,
    modifiedAt: nowIso,
    workingDirectories: msg.params.workingDirectories ?? ['file:///workspace'],
    chats: [{ resource: chatUri, title: 'Main', status: 1, modifiedAt: nowIso }],
    defaultChat: chatUri,
    lifecycle: 'creating',
  })
  registerChat(uri, {
    resource: chatUri,
    title: 'Main',
    status: 1,
    modifiedAt: nowIso,
    turns: [],
  })

  reply(conn, msg.id, null)
  const entry = sessions.get(uri)
  notifyAll('root/sessionAdded', { channel: ROOT, summary: entry.summary })
  notifyActionAll(ROOT, {
    type: 'root/activeSessionsChanged',
    activeSessions: activeSessionCount(),
  })

  // Creating → Ready once the provider would have spun up.
  later(conn, 1200, () => {
    notifyActionAll(uri, { type: 'session/ready' })
    entry.state.lifecycle = 'ready'
  for (const [chatUri, chat] of chats) {
    if (chat.session !== uri) continue
    for (const turnId of chat.sim.keys()) stopSim(chat, turnId)
    chats.delete(chatUri)
  }
  })
}

function handleDisposeSession(conn, msg) {
  const uri = msg.params?.channel
  if (!uri || !sessions.has(uri)) return replyError(conn, msg.id, -32004, 'Session not found')
  sessions.delete(uri)
  reply(conn, msg.id, null)
  notifyAll('root/sessionRemoved', { channel: ROOT, session: uri })
  notifyActionAll(ROOT, {
    type: 'root/activeSessionsChanged',
    activeSessions: activeSessionCount(),
  })
}

function handleSubscribe(conn, msg) {
  const uri = msg.params?.channel

  if (uri === ROOT) {
    reply(conn, msg.id, {
      snapshot: {
        resource: ROOT,
        state: { agents, activeSessions: activeSessionCount(), config: rootConfig },
        fromSeq: conn.seq,
      },
    })
    return
  }

  const entry = uri ? sessions.get(uri) : undefined
  if (entry) {
    reply(conn, msg.id, {
      snapshot: { resource: uri, state: entry.state, fromSeq: conn.seq },
    })
    scheduleSessionDemos(conn, uri, entry)
    return
  }

  // Chat channels: full `ChatState` snapshot (unknown chats materialize empty).
  if (uri?.startsWith('ahp-chat:/')) {
    const chat = chats.get(uri) ?? ensureChat(sessionForChat(uri), uri)
    reply(conn, msg.id, {
      snapshot: { resource: uri, state: chat.state, fromSeq: conn.seq },
    })
    return
  }

  reply(conn, msg.id, {})
}

/**
 * History pagination: dispatch `chat/turnsLoaded` (ordered in the chat's
 * subscription) *before* replying — the result itself is intentionally empty.
 */
function handleFetchTurns(conn, msg) {
  const uri = msg.params?.channel
  const chat = uri ? chats.get(uri) : undefined
  if (!chat) return replyError(conn, msg.id, -32602, 'Unknown chat channel')

  const base = Date.now()
  const turns = [3, 2, 1].map((age) => ({
    id: `old-${uri.slice(-8)}-${base - age}`,
    startedAt: new Date(base - age * 3600e3).toISOString(),
    duration: 1800 + age * 100,
    message: userMsg(`Older question #${age} about this project.`),
    responseParts: [
      mdPart(`old-md-${age}`, `Older answer #${age} — kept in the tail window before paging.`),
    ],
    usage: { inputTokens: 120, outputTokens: 40, model: 'claude-haiku-4' },
    state: 'complete',
  }))

  applyChat(uri, { type: 'chat/turnsLoaded', turns, turnsNextCursor: undefined })
  reply(conn, msg.id, {})
}

/** Live `session/*` envelopes a few seconds after a session is opened. */
function scheduleSessionDemos(conn, uri, entry) {
  const mainChat = entry.state.defaultChat ?? entry.state.chats[0]?.resource

  later(conn, 1500, () => {
    notifyActionAll(uri, { type: 'session/activityChanged', activity: 'Scanning the repository…' })
    mutateSummary(uri, { activity: 'Scanning the repository…' })
  })

  later(conn, 3500, () => {
    const title = `${entry.summary.title.replace(/ — updated live$/, '')} — updated live`
    notifyActionAll(uri, { type: 'session/titleChanged', title })
    mutateSummary(uri, { title })
  })

  later(conn, 5500, () => {
    const chat = {
      resource: `ahp-chat:/${randomUUID()}`,
      title: 'Follow-up',
      status: 1,
      modifiedAt: new Date().toISOString(),
    }
    notifyActionAll(uri, { type: 'session/chatAdded', summary: chat })
    entry.state = { ...entry.state, chats: [...entry.state.chats, chat] }
    ensureChat(uri, chat.resource)
    mutateSummary(uri, { modifiedAt: chat.modifiedAt })
  })

  later(conn, 7500, () => {
    if (!mainChat) return
    const stamp = Date.now()
    notifyActionAll(uri, {
      type: 'session/inputNeededSet',
      request: {
        id: `in-${stamp}`,
        chat: mainChat,
        kind: 'chatInput',
        request: {
          id: `req-${stamp}`,
          message: 'Confirm the target branch before I continue',
        },
      },
    })
    mutateSummary(uri, {
      status: 24 | 32, // InputNeeded | IsRead
      activity: 'Waiting for your reply',
      modifiedAt: new Date().toISOString(),
    })
  })
}

// ─── Connection wiring ──────────────────────────────────────────────────────

const wss = new WebSocketServer({ port: PORT })

wss.on('connection', (ws) => {
  const conn = { ws, seq: 2, timers: new Set() }
  connections.add(conn)
  console.log(`[mock-host] client connected (${connections.size} total)`)

  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(String(raw))
    } catch {
      return
    }
    if (msg.id === undefined) {
      // Notification: write-ahead dispatches and unsubscribes.
      if (msg.method === 'dispatchAction') handleDispatchAction(conn, msg)
      return
    }

    switch (msg.method) {
      case 'initialize':
        return handleInitialize(conn, msg)
      case 'listSessions':
        return handleListSessions(conn, msg)
      case 'createSession':
        return handleCreateSession(conn, msg)
      case 'disposeSession':
        return handleDisposeSession(conn, msg)
      case 'subscribe':
        return handleSubscribe(conn, msg)
      case 'fetchTurns':
        return handleFetchTurns(conn, msg)
      case 'resourceList': {
        const names = folders[msg.params?.uri]
        if (!names) return replyError(conn, msg.id, -32008, 'Directory not found')
        return reply(conn, msg.id, { entries: names.map((name) => ({ name, type: 'directory' })) })
      }
      default:
        // ping / resolveSessionConfig / … — acknowledge with an empty result.
        return reply(conn, msg.id, {})
    }
  })

  ws.on('close', () => {
    for (const timer of conn.timers) clearTimeout(timer)
    conn.timers.clear()
    connections.delete(conn)
    console.log(`[mock-host] client disconnected (${connections.size} total)`)
  })
})

console.log(`[mock-host] listening on ws://localhost:${PORT}`)
