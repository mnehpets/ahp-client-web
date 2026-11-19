<script setup lang="ts">
import { ref } from 'vue'
import { FwbButton, FwbInput } from 'flowbite-vue'
import AhpClient from './AhpClient.vue'
import { newClientId, type ConnectionStatus } from '../ahp/connection'

/**
 * Self-managing variant of `<ahp-client>` for embeds without an app shell:
 * it persists the server URL and client ID under `storagePrefix` and renders
 * a small header for editing the URL. The inner component stays a pure view
 * over the URL it is given — it knows nothing about storage or editing.
 */
const props = withDefaults(
  defineProps<{
    /** Prefix for the localStorage keys (`${prefix}.hostUrl`, `${prefix}.clientId`). */
    storagePrefix?: string
    /** Passed through to the inner `<ahp-client>`. */
    clientId?: string
    /** Passed through to the inner `<ahp-client>`. */
    autoConnect?: boolean
  }>(),
  { storagePrefix: 'ahp-client', autoConnect: true },
)

const emit = defineEmits<{
  'status-change': [status: ConnectionStatus]
  connected: []
  disconnected: []
  error: [message: string]
}>()

// Draft/commit split: typing doesn't tear down the connection per keystroke.
const urlKey = `${props.storagePrefix}.hostUrl`
const draft = ref(localStorage.getItem(urlKey) ?? '')
const hostUrl = ref(draft.value)

// Stable identity across reloads for embeds that don't pass `clientId`
// explicitly. An explicit prop wins and storage is left untouched.
const clientIdKey = `${props.storagePrefix}.clientId`
const storedClientId = props.clientId ?? localStorage.getItem(clientIdKey) ?? newClientId()
if (!props.clientId) localStorage.setItem(clientIdKey, storedClientId)

function applyUrl(): void {
  const url = draft.value.trim()
  if (url) localStorage.setItem(urlKey, url)
  else localStorage.removeItem(urlKey)
  hostUrl.value = url
}

const inner = ref<InstanceType<typeof AhpClient> | null>(null)

defineExpose({
  connect: () => inner.value?.connect(),
  disconnect: () => inner.value?.disconnect(),
})
</script>

<template>
  <div class="ahp-scope">
    <header
      class="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5"
    >
      <span class="text-xs font-medium text-slate-500">Server</span>
      <fwb-input
        v-model="draft"
        placeholder="ws://localhost:8765"
        size="sm"
        wrapper-class="max-w-72"
        autocomplete="off"
        spellcheck="false"
        @keyup.enter="applyUrl"
      />
      <fwb-button size="sm" @click="applyUrl">Apply</fwb-button>
    </header>

    <AhpClient
      ref="inner"
      class="min-h-0 flex-1"
      :host-url="hostUrl"
      :client-id="storedClientId"
      :auto-connect="autoConnect"
      @status-change="emit('status-change', $event)"
      @connected="emit('connected')"
      @disconnected="emit('disconnected')"
      @error="emit('error', $event)"
    />
  </div>
</template>
