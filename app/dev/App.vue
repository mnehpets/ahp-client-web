<script setup lang="ts">
import { ref } from 'vue'
import { FwbButton, FwbInput, FwbToggle } from 'flowbite-vue'
import AhpClient from '../src/components/AhpClient.vue'
import type { ConnectionStatus } from '../src/ahp/connection'

/**
 * Dev harness: stands in for a host application. It owns the server URL
 * (persisted in its own localStorage key) and hands it to <ahp-client> as a
 * prop — the component itself never touches storage.
 */
const STORAGE_KEY = 'ahp-client.dev.hostUrl'

// The draft is what the input shows; the committed URL is what the component
// sees, so typing doesn't tear down the connection on every keystroke.
const draft = ref(localStorage.getItem(STORAGE_KEY) ?? '')
const hostUrl = ref(draft.value)
const autoConnect = ref(true)
const status = ref<ConnectionStatus>('idle')

function applyUrl(): void {
  const url = draft.value.trim()
  if (url) localStorage.setItem(STORAGE_KEY, url)
  else localStorage.removeItem(STORAGE_KEY)
  hostUrl.value = url
}
</script>

<template>
  <div class="flex h-screen flex-col overflow-hidden bg-slate-100 text-slate-900 antialiased">
    <header class="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
      <div
        class="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white"
      >
        A
      </div>
      <div class="min-w-0">
        <h1 class="text-sm font-semibold leading-tight text-slate-900">
          AHP Web Client <span class="font-normal text-slate-400">dev harness</span>
        </h1>
        <p class="truncate text-[11px] text-slate-400">
          The host app owns the server URL; <code>&lt;ahp-client&gt;</code> just renders it.
        </p>
      </div>
      <div class="ml-auto flex items-center gap-3">
        <fwb-toggle v-model="autoConnect" size="sm" label="autoConnect" />
        <fwb-input
          v-model="draft"
          placeholder="ws://localhost:8765"
          size="sm"
          wrapper-class="w-72"
          autocomplete="off"
          spellcheck="false"
          @keyup.enter="applyUrl"
        />
        <fwb-button size="sm" @click="applyUrl">Apply</fwb-button>
        <span class="w-20 text-right font-mono text-xs text-slate-500">{{ status }}</span>
      </div>
    </header>

    <AhpClient
      class="min-h-0 flex-1"
      :host-url="hostUrl"
      :auto-connect="autoConnect"
      @status-change="status = $event"
    />
  </div>
</template>
