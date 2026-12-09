<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FwbButton } from 'flowbite-vue'
import type { AgentSelection, ModelSelection } from '@microsoft/agent-host-protocol'
import type { MessageSelection } from '../ahp/chat'
import { agentOptions } from '../ahp/session'
import { describeError, type DescribedError } from '../ahp/errors'
import { useConnection } from '../composables/useConnection'
import { useRootChannel } from '../composables/useRootChannel'
import Composer from './Composer.vue'
import ErrorNote from './ErrorNote.vue'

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
const folder = ref<string | null>(null)
const busy = ref(false)
const error = ref<DescribedError | null>(null)

// The protocol has no "default harness" marker, so the host's default can't be
// shown — the first harness the host lists is preselected instead, which keeps
// the harness explicit (and its models selectable).
watch(
  harnesses,
  (list) => {
    if (!provider.value && list.length) provider.value = list[0].provider
  },
  { immediate: true },
)

const harness = computed(() => harnesses.value.find((h) => h.provider === provider.value))
// The harness's model catalogue and the custom agents it advertises are known
// before any session exists. A harness that only discovers agents from the
// session's workspace (directory customizations) lists none until creation.
const models = computed(() => harness.value?.models ?? [])
const agents = computed(() => agentOptions(harness.value ?? {}))

// Model ids and agents are harness-specific.
watch(provider, () => {
  modelSelection.value = null
  agentSelection.value = null
})

async function onSend(): Promise<void> {
  const message = text.value
  if (!message.trim() || busy.value) return
  busy.value = true
  error.value = null
  try {
    const uri = await createSession({
      provider: provider.value || undefined,
      workingDirectories: folder.value ? [folder.value] : undefined,
    })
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
    </header>

    <div class="flex min-h-0 flex-1 items-center justify-center p-10 text-center">
      <p class="text-sm text-slate-400">Write the first message below to begin.</p>
    </div>

    <Composer
      v-model:text="text"
      v-model:model-selection="modelSelection"
      v-model:agent-selection="agentSelection"
      v-model:provider="provider"
      v-model:folder="folder"
      is-new
      :disabled="busy"
      :models="models"
      :agents="agents"
      @submit="onSend"
    >
      <template #notice>
        <p v-if="error" class="mb-2 text-xs text-red-600">
          Could not create the session: <ErrorNote :error="error" />
        </p>
      </template>
      <template #actions>
        <fwb-button size="sm" :loading="busy" :disabled="busy || !text.trim()" @click="onSend">
          Send
        </fwb-button>
      </template>
    </Composer>
  </section>
</template>
