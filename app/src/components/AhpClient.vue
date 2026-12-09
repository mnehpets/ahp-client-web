<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FwbAlert, FwbButton, FwbInput, FwbModal, FwbSpinner } from 'flowbite-vue'
import SessionsSidebar from './SessionsSidebar.vue'
import SessionView from './SessionView.vue'
import NewSessionView, { type FirstMessage } from './NewSessionView.vue'
import CapabilitiesPanel from './CapabilitiesPanel.vue'
import HarnessCatalogue from './HarnessCatalogue.vue'
import TrustSettings from './TrustSettings.vue'
import ErrorNote from './ErrorNote.vue'
import { createConnectionStore, type ConnectionStatus } from '../ahp/connection'
import { maskHostUrl } from '../lib/format'
import { provideConnection } from '../composables/useConnection'

/**
 * The embeddable AHP client workspace.
 *
 * The component owns its connection internally; the host app's only input is
 * `hostUrl` (and optionally `clientId`). The host owns persistence — nothing
 * is written to localStorage here. Changing the `hostUrl` prop disconnects
 * from the old host and connects to the new one.
 */
const props = withDefaults(
  defineProps<{
    /** AHP host WebSocket URL, e.g. `ws://localhost:8765`. Owned by the host app. */
    hostUrl?: string | null
    /** Stable client ID for the handshake; generated when omitted. */
    clientId?: string
    /** Connect automatically whenever `hostUrl` is set. */
    autoConnect?: boolean
  }>(),
  { hostUrl: null, autoConnect: true },
)

const emit = defineEmits<{
  /** The user committed a different server URL (v-model:host-url). */
  'update:hostUrl': [url: string]
  'status-change': [status: ConnectionStatus]
  connected: []
  disconnected: []
  error: [message: string]
}>()

const connection = createConnectionStore({
  initialHostUrl: props.hostUrl ?? '',
  initialClientId: props.clientId,
})
provideConnection(connection)

const { status, error, hostUrl, clientId, seenServerSeq, initializeResult, connect, disconnect } =
  connection

// Root-channel views for the host drawer. Computed here (not via
// useRootChannel): a component cannot inject its own provide().
const harnesses = computed(() => connection.rootState.value.agents)
const activeSessions = computed(() => connection.rootState.value.activeSessions ?? null)

const connected = computed(() => status.value === 'connected')

/** The session open in the workbench (chat-first workspace). */
const selectedSessionUri = ref<string | null>(null)
/** Workspace mode: a blank, not-yet-created session is being composed. */
const creatingSession = ref(false)
/** First message of a just-created session, waiting for its chat to send it. */
const firstMessage = ref<FirstMessage | null>(null)

function onSelect(uri: string | null): void {
  creatingSession.value = false
  firstMessage.value = null
  selectedSessionUri.value = uri
}

function onCreated(uri: string, first: FirstMessage): void {
  creatingSession.value = false
  firstMessage.value = first
  selectedSessionUri.value = uri
}

// Session URIs are host-specific — a selection must not survive a disconnect
// (the next connection may be a different host entirely).
watch(status, (s, prev) => {
  emit('status-change', s)
  if (s === 'connected') emit('connected')
  if (prev === 'connected' && s !== 'connected') {
    emit('disconnected')
    selectedSessionUri.value = null
    creatingSession.value = false
    firstMessage.value = null
  }
})

watch(
  () => connection.error.value,
  (e) => {
    if (e) emit('error', e.message)
  },
)

/** Follow the host's URL: drop the old connection, dial the new one. */
watch(
  () => props.hostUrl,
  (url) => {
    const next = url ?? ''
    if (next === hostUrl.value) return
    // Safe even when idle: clears any error and resets session state.
    disconnect()
    hostUrl.value = next
    if (props.autoConnect && next) void connect()
  },
)

onMounted(() => {
  if (props.autoConnect && props.hostUrl) void connect()
})

onBeforeUnmount(() => {
  disconnect()
})

// ─── Host status bar ────────────────────────────────────────────────────────

/**
 * The URL being edited while not connected. Committing it (Enter, or the
 * connect button) reports it through `update:hostUrl` and dials it.
 */
const urlDraft = ref(props.hostUrl ?? '')
watch(
  () => props.hostUrl,
  (url) => {
    urlDraft.value = url ?? ''
  },
)

function connectToDraft(): void {
  const url = urlDraft.value.trim()
  if (!url) return
  emit('update:hostUrl', url)
  // The parent may not follow the event; the connection must not depend on it.
  if (url !== hostUrl.value) {
    disconnect()
    hostUrl.value = url
  }
  void connect()
}

const statusLabel = computed(() => {
  if (connected.value) return { text: 'Connected', color: 'text-emerald-600' }
  if (status.value === 'connecting') return { text: 'Connecting…', color: 'text-amber-600' }
  if (error.value) return { text: 'Connection failed', color: 'text-red-600' }
  return { text: 'Disconnected', color: 'text-slate-500' }
})

/** Host-level info (capabilities, harnesses) — rarely needed, shown in a modal. */
const hostModalOpen = ref(false)

defineExpose({
  connect: () => connect(),
  disconnect: () => disconnect(),
})
</script>

<template>
  <!-- .ahp-scope scopes the library stylesheet; its layout/colors come from
       the .ahp-scope rule in style.css (scoped utilities can't style the
       root element itself). -->
  <div class="ahp-scope">
    <!-- Host status bar: always present. The URL is only editable while there
         is no connection; its query (often the access token) is never shown. -->
    <header
      class="flex shrink-0 items-center justify-end gap-3 border-b border-slate-200 bg-white px-4 py-2"
    >
      <span
        v-if="connected || status === 'connecting'"
        class="min-w-0 truncate text-xs"
        :class="statusLabel.color"
        :title="maskHostUrl(hostUrl)"
      >
        <span class="font-medium">{{ statusLabel.text }}</span>
        <span class="ml-2 font-mono text-[11px] opacity-80">{{ maskHostUrl(hostUrl) }}</span>
      </span>
      <template v-else>
        <span class="shrink-0 text-xs font-medium" :class="statusLabel.color">
          {{ statusLabel.text }}
        </span>
        <fwb-input
          v-model="urlDraft"
          placeholder="ws://localhost:8765"
          size="sm"
          wrapper-class="min-w-0 max-w-md flex-1"
          aria-label="Server URL"
          autocomplete="off"
          spellcheck="false"
          @keyup.enter="connectToDraft"
        />
      </template>
      <div class="flex shrink-0 items-center gap-2">
        <fwb-button
          v-if="connected || status === 'connecting'"
          size="sm"
          color="red"
          outline
          :aria-label="connected ? 'Disconnect' : 'Cancel connecting'"
          :title="connected ? 'Disconnect' : 'Cancel connecting'"
          @click="disconnect"
        >
          <span class="icon-[mdi--lan-disconnect] block size-4" aria-hidden="true"></span>
        </fwb-button>
        <fwb-button
          v-else
          size="sm"
          :disabled="!urlDraft.trim()"
          aria-label="Connect"
          title="Connect"
          @click="connectToDraft"
        >
          <span class="icon-[mdi--lan-connect] block size-4" aria-hidden="true"></span>
        </fwb-button>
        <fwb-button
          size="sm"
          color="alternative"
          :disabled="!connected"
          aria-label="Host details"
          title="Host details"
          @click="hostModalOpen = true"
        >
          <span class="icon-[mdi--information-outline] block size-4" aria-hidden="true"></span>
        </fwb-button>
      </div>
    </header>

    <!-- Connected: workspace -->
    <template v-if="connected">
      <div class="flex min-h-0 flex-1">
        <SessionsSidebar
          class="w-72 shrink-0"
          :selected-uri="creatingSession ? null : selectedSessionUri"
          :creating="creatingSession"
          @select="onSelect"
          @new="creatingSession = true"
        />
        <NewSessionView v-if="creatingSession" class="min-w-0 flex-1" @created="onCreated" />
        <SessionView
          v-else
          class="min-w-0 flex-1"
          :session-uri="selectedSessionUri"
          :first-message="firstMessage"
          @first-message-sent="firstMessage = null"
          @closed="onSelect(null)"
        />
      </div>
    </template>

    <!-- Connecting -->
    <div
      v-else-if="status === 'connecting'"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 text-slate-500"
    >
      <fwb-spinner size="8" />
      <p class="text-sm">Connecting to {{ maskHostUrl(hostUrl) }}…</p>
    </div>

    <!-- Connection failed (or the host went away) -->
    <div
      v-else-if="error"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6"
    >
      <slot name="error" :error="error" :retry="() => connect()">
        <div class="w-full max-w-md space-y-4 text-center">
          <h2 class="text-lg font-semibold text-slate-900">Connection failed</h2>
          <fwb-alert type="danger" border class="px-3 py-2">
            <ErrorNote :error="error" />
          </fwb-alert>
          <fwb-button @click="connect">Retry</fwb-button>
        </div>
      </slot>
    </div>

    <!-- Disconnected: no URL, or a URL with autoConnect disabled -->
    <div
      v-else
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-slate-500"
    >
      <slot name="disconnected" :connect="() => connect()">
        <template v-if="hostUrl">
          <p class="text-sm">Not connected to {{ maskHostUrl(hostUrl) }}.</p>
          <fwb-button @click="connect">Connect</fwb-button>
        </template>
        <p v-else class="text-sm">No AHP server configured.</p>
      </slot>
    </div>

    <!-- Host details: rarely needed reference info, so it lives in a modal
         rather than competing with the workspace -->
    <fwb-modal
      v-if="hostModalOpen"
      size="2xl"
      focus-trap
      header-class="border-b border-slate-200 px-5 py-3"
      body-class="space-y-5 px-5 py-4"
      @close="hostModalOpen = false"
    >
      <template #header>
        <h2 class="text-sm font-semibold text-slate-900">Host</h2>
      </template>
      <template #body>
        <CapabilitiesPanel
          v-if="initializeResult"
          :init="initializeResult"
          :host-url="hostUrl"
          :client-id="clientId"
          :seen-server-seq="seenServerSeq"
        />
        <TrustSettings />
        <HarnessCatalogue :harnesses="harnesses" :active-sessions="activeSessions" />
      </template>
    </fwb-modal>
  </div>
</template>
