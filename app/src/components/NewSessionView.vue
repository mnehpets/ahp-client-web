<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FwbButton, FwbSelect } from 'flowbite-vue'
import type { AgentSelection, ModelSelection } from '@microsoft/agent-host-protocol'
import type { MessageSelection } from '../ahp/chat'
import { agentOptions } from '../ahp/session'
import { describeError, type DescribedError } from '../ahp/errors'
import { useConnection } from '../composables/useConnection'
import { useRootChannel } from '../composables/useRootChannel'
import ErrorNote from './ErrorNote.vue'
import SelectionBar from './SelectionBar.vue'

/** The first message, handed over so the new session's chat can send it. */
export interface FirstMessage {
  text: string
  selection: MessageSelection
}

const emit = defineEmits<{ created: [uri: string, first: FirstMessage] }>()

// The "before create" mode of the workspace: a blank session that exists only
// on this client. Nothing is requested from the host until the user sends the
// first message — then the session is created and the message goes to its chat.
const { createSession } = useConnection()
const { harnesses } = useRootChannel()

const provider = ref('')
const text = ref('')
const modelSelection = ref<ModelSelection | null>(null)
const agentSelection = ref<AgentSelection | null>(null)
const busy = ref(false)
const error = ref<DescribedError | null>(null)

const providerOptions = computed(() =>
  harnesses.value.map((h) => ({ name: h.displayName || h.provider, value: h.provider })),
)
// The protocol has no "default harness" marker, so the host's default can't be
// shown — the first harness the host lists is preselected instead, which keeps
// the harness explicit (and its models selectable).
watch(
  providerOptions,
  (options) => {
    if (!provider.value && options.length) provider.value = options[0].value
  },
  { immediate: true },
)

const harness = computed(() => harnesses.value.find((h) => h.provider === provider.value))
// The harness's model catalogue and the custom agents it advertises are known
// before any session exists. A harness that only discovers agents from the
// session's workspace (directory customizations) lists none until creation.
const models = computed(() => harness.value?.models ?? [])
const agents = computed(() => agentOptions(harness.value ?? {}))

function onProvider(raw: string): void {
  provider.value = raw
  // Model ids and agents are harness-specific.
  modelSelection.value = null
  agentSelection.value = null
}

async function onSend(): Promise<void> {
  const message = text.value
  if (!message.trim() || busy.value) return
  busy.value = true
  error.value = null
  try {
    const uri = await createSession({ provider: provider.value || undefined })
    emit('created', uri, {
      text: message,
      selection: {
        ...(modelSelection.value ? { model: modelSelection.value } : {}),
        ...(agentSelection.value ? { agent: agentSelection.value } : {}),
      },
    })
  } catch (e) {
    error.value = describeError(e)
  } finally {
    busy.value = false
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void onSend()
  }
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col">
    <header
      class="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 border-l-4 border-l-indigo-500 bg-indigo-50/60 px-4 py-3 shadow-sm"
    >
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-lg font-bold leading-tight text-slate-900">New session</h1>
        <p class="mt-0.5 truncate text-xs text-slate-500">
          Not created yet — it starts when you send the first message.
        </p>
      </div>
      <!-- A session is bound to its harness for life, so it is chosen here. -->
      <fwb-select
        :model-value="provider"
        :options="providerOptions"
        placeholder="Choose a harness"
        size="sm"
        wrapper-class="w-48"
        aria-label="Harness for the new session"
        :disabled="busy"
        @update:model-value="onProvider(String($event))"
      />
    </header>

    <div class="flex min-h-0 flex-1 items-center justify-center p-10 text-center">
      <p class="text-sm text-slate-400">Write the first message below to begin.</p>
    </div>

    <div class="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
      <div class="mx-auto max-w-3xl">
        <p v-if="error" class="mb-2 text-xs text-red-600">
          Could not create the session: <ErrorNote :error="error" />
        </p>
        <SelectionBar
          v-model:model-selection="modelSelection"
          v-model:agent-selection="agentSelection"
          :models="models"
          :agents="agents"
          :disabled="busy"
        />
        <textarea
          v-model="text"
          rows="3"
          class="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-400 focus:outline-none"
          :disabled="busy"
          placeholder="Message the agent… (Enter to send · Shift+Enter for a newline)"
          @keydown="onKeydown"
        />
        <div class="mt-2">
          <fwb-button size="sm" :loading="busy" :disabled="busy || !text.trim()" @click="onSend">
            Send
          </fwb-button>
        </div>
      </div>
    </div>
  </section>
</template>
