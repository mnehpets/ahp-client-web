<script setup lang="ts">
import { ref } from 'vue'
import AhpClient from './AhpClient.vue'
import { newClientId, type ConnectionStatus } from '../ahp/connection'

/**
 * Self-managing variant of `<ahp-client>` for embeds without an app shell:
 * it saves the server URL and client ID under `storagePrefix`. The user edits
 * the URL in the inner component's host status bar; this component saves it
 * when the inner component emits `update:host-url`. The inner component knows
 * nothing about storage.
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

const urlKey = `${props.storagePrefix}.hostUrl`
const hostUrl = ref(localStorage.getItem(urlKey) ?? '')

// Stable identity across reloads for embeds that don't pass `clientId`
// explicitly. An explicit prop wins and storage is left untouched.
const clientIdKey = `${props.storagePrefix}.clientId`
const storedClientId = props.clientId ?? localStorage.getItem(clientIdKey) ?? newClientId()
if (!props.clientId) localStorage.setItem(clientIdKey, storedClientId)

function onUrl(url: string): void {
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
    <AhpClient
      ref="inner"
      class="min-h-0 flex-1"
      :host-url="hostUrl"
      :client-id="storedClientId"
      :auto-connect="autoConnect"
      @update:host-url="onUrl"
      @status-change="emit('status-change', $event)"
      @connected="emit('connected')"
      @disconnected="emit('disconnected')"
      @error="emit('error', $event)"
    />
  </div>
</template>
