<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FwbButton, FwbModal, FwbSpinner } from 'flowbite-vue'
import ConnectionScreen from './components/ConnectionScreen.vue'
import SessionsSidebar from './components/SessionsSidebar.vue'
import SessionView from './components/SessionView.vue'
import CapabilitiesPanel from './components/CapabilitiesPanel.vue'
import HarnessCatalogue from './components/HarnessCatalogue.vue'
import { createAhpClientStore } from './ahp/connection'
import { provideConnection } from './composables/useConnection'

const connection = createAhpClientStore()
provideConnection(connection)

const { status, hostUrl, clientId, seenServerSeq, initializeResult, disconnect } = connection

// Root-channel views for the host drawer. Computed here (not via
// useRootChannel): a component cannot inject its own provide().
const harnesses = computed(() => connection.rootState.value.agents)
const activeSessions = computed(() => connection.rootState.value.activeSessions ?? null)

const connected = computed(() => status.value === 'connected')

/** The session open in the workbench (chat-first workspace). */
const selectedSessionUri = ref<string | null>(null)

// Session URIs are host-specific — a selection must not survive a disconnect
// (the next connection may be a different host entirely).
watch(status, (s) => {
  if (s !== 'connected') selectedSessionUri.value = null
})

/** Host-level info (capabilities, harnesses) — rarely needed, shown in a modal. */
const hostModalOpen = ref(false)

const badge = computed(() => {
  switch (status.value) {
    case 'connected':
      return { dot: 'bg-emerald-500', label: 'connected' } as const
    case 'connecting':
      return { dot: 'bg-amber-500', label: 'connecting' } as const
    case 'error':
      return { dot: 'bg-red-500', label: 'error' } as const
    default:
      return { dot: 'bg-slate-300', label: 'idle' } as const
  }
})
</script>

<template>
  <div class="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900 antialiased">
    <header class="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
      <div
        class="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white"
      >
        A
      </div>
      <div class="min-w-0">
        <h1 class="text-sm font-semibold leading-tight text-slate-900">AHP Web Client</h1>
        <p v-if="connected" class="truncate font-mono text-[11px] text-slate-400">{{ hostUrl }}</p>
      </div>
      <div class="ml-auto flex items-center gap-2">
        <span class="flex items-center gap-1.5 text-xs text-slate-500">
          <span class="h-2 w-2 rounded-full" :class="badge.dot" />
          {{ badge.label }}
        </span>
        <FwbButton
          v-if="connected"
          size="xs"
          color="alternative"
          @click="hostModalOpen = true"
        >
          Host
        </FwbButton>
        <FwbButton v-if="connected" size="xs" color="alternative" @click="disconnect">
          Disconnect
        </FwbButton>
      </div>
    </header>

    <ConnectionScreen
      v-if="status === 'idle' || status === 'error'"
      class="min-h-0 flex-1 overflow-y-auto"
    />

    <div
      v-else-if="status === 'connecting'"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 text-slate-500"
    >
      <FwbSpinner size="8" color="purple" />
      <p class="text-sm">Connecting to {{ hostUrl }}…</p>
    </div>

    <div v-else class="flex min-h-0 flex-1">
      <SessionsSidebar
        class="w-72 shrink-0"
        :selected-uri="selectedSessionUri"
        @select="selectedSessionUri = $event"
      />
      <SessionView
        class="min-w-0 flex-1"
        :session-uri="selectedSessionUri"
        @closed="selectedSessionUri = null"
      />
    </div>

    <!-- Host details: rarely needed reference info, so it lives in a modal
         rather than competing with the workspace -->
    <FwbModal
      v-if="hostModalOpen"
      size="lg"
      body-class="space-y-5"
      @close="hostModalOpen = false"
      @click:outside="hostModalOpen = false"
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
        <HarnessCatalogue :harnesses="harnesses" :active-sessions="activeSessions" />
      </template>
    </FwbModal>
  </div>
</template>
