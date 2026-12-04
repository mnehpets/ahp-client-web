<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { FwbAlert, FwbButton, FwbSpinner } from 'flowbite-vue'
import type {
  AgentSelection,
  ChatSummary,
  ModelSelection,
  SessionModelInfo,
} from '@microsoft/agent-host-protocol'
import { prefillSelection, resumableTurn, type MessageSelection } from '../ahp/chat'
import type { AgentOption } from '../ahp/session'
import { useConnection } from '../composables/useConnection'
import ChatTurn from './ChatTurn.vue'
import ErrorNote from './ErrorNote.vue'
import SelectionBar from './SelectionBar.vue'
import type { FirstMessage } from './NewSessionView.vue'

const props = defineProps<{
  uri: string
  chat: ChatSummary
  models: SessionModelInfo[]
  agents: AgentOption[]
  /** Written in the new-session view; sent once, as soon as this chat is open. */
  firstMessage?: FirstMessage | null
}>()
const emit = defineEmits<{ firstMessageSent: [] }>()

// Channel view: this component owns one `ahp-chat:` subscription.
const connection = useConnection()
const channel = connection.openChat(props.uri)
onBeforeUnmount(() => connection.closeChat(props.uri))

const state = channel.state

const hasActiveTurn = computed(() => state.value?.activeTurn !== undefined)
const resumable = computed(() => (state.value ? resumableTurn(state.value) : null))
const steering = computed(() => state.value?.steeringMessage ?? null)
const queued = computed(() => state.value?.queuedMessages ?? [])
const mode = computed(() =>
  String(state.value?.interactivity ?? props.chat.interactivity ?? 'full'),
)
/** The user may send messages (composer, steering, queueing). */
const interactive = computed(() => mode.value === 'full' && channel.status.value === 'open')
/**
 * The user may answer what the agent is blocked on (tool confirmations, input
 * requests). Wider than `interactive`: `read-only` only rules out sending
 * messages, and a tool-spawned worker chat would otherwise hang unanswered.
 */
const answerable = computed(() => mode.value !== 'hidden' && channel.status.value === 'open')

// ─── Composer (local text + per-message selection; synced as `chat/draftChanged`) ─

const composerText = ref('')
const modelSelection = ref<ModelSelection | null>(null)
const agentSelection = ref<AgentSelection | null>(null)
let draftSeeded = false

/** The selected agent may pin a model — the pin wins over the model select. */
const pinnedModel = computed(
  () => props.agents.find((a) => a.uri === agentSelection.value?.uri)?.model ?? null,
)
const selection = computed<MessageSelection>(() => ({
  ...(modelSelection.value && !pinnedModel.value ? { model: modelSelection.value } : {}),
  ...(agentSelection.value ? { agent: agentSelection.value } : {}),
}))
const agentNames = computed(() => Object.fromEntries(props.agents.map((a) => [a.uri, a.name])))

watch(
  state,
  (s) => {
    if (!draftSeeded && s) {
      composerText.value = s.draft?.text ?? ''
      const seeded = prefillSelection(s)
      modelSelection.value = seeded.model ?? null
      agentSelection.value = seeded.agent ?? null
      draftSeeded = true
    }
  },
  { immediate: true },
)

// A session created from the new-session view: its first message was composed
// before the chat existed, so it is sent here the moment the channel is open.
let firstSent = false
watch(
  [() => props.firstMessage, interactive],
  ([first, ready]) => {
    if (!first || !ready || firstSent) return
    firstSent = true
    channel.sendMessage(first.text, first.selection)
    emit('firstMessageSent')
  },
  { immediate: true },
)

watch([composerText, selection], () => channel.syncDraft(composerText.value, selection.value))

function onSubmit(): void {
  const text = composerText.value
  if (!text.trim()) return
  if (hasActiveTurn.value) channel.sendQueued(text, selection.value)
  else channel.sendMessage(text, selection.value)
  composerText.value = ''
}

function onSteer(): void {
  const text = composerText.value
  if (!text.trim()) return
  channel.sendSteering(text, selection.value)
  composerText.value = ''
}

function onKeydown(event: KeyboardEvent): void {
  // Enter sends; Shift+Enter inserts a newline.
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (interactive.value) onSubmit()
  }
}

// Scroll behavior: the bottom ("now") is the default on open, and the view
// follows the active turn as it streams. Paging older turns keeps its visual
// anchor instead of jumping.
const transcriptEl = ref<HTMLElement | null>(null)
let scrollSeeded = false

function scrollToBottom(): void {
  const el = transcriptEl.value
  if (el) el.scrollTop = el.scrollHeight
}

watch(
  state,
  (s) => {
    if (!s || scrollSeeded) return
    scrollSeeded = true
    void nextTick(scrollToBottom)
  },
  { immediate: true },
)

watch(
  () => [state.value?.activeTurn?.id, state.value?.activeTurn?.responseParts.length] as const,
  () => {
    void nextTick(scrollToBottom)
  },
)

async function onLoadOlder(): Promise<void> {
  const el = transcriptEl.value
  const gap = el ? el.scrollHeight - el.scrollTop : 0
  await channel.loadOlderTurns()
  await nextTick()
  const target = transcriptEl.value
  if (target) target.scrollTop = target.scrollHeight - gap
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- Channel projection status -->
    <div
      v-if="channel.status.value === 'loading'"
      class="flex flex-1 items-center justify-center gap-3 text-slate-500"
    >
      <fwb-spinner size="4" />
      <p class="text-sm">Opening the chat…</p>
    </div>
    <div
      v-else-if="channel.status.value === 'error' && channel.error.value"
      class="flex flex-1 items-center justify-center p-6"
    >
      <p class="text-sm text-red-600">
        Chat channel error: <ErrorNote :error="channel.error.value" />
      </p>
    </div>
    <div v-else-if="channel.status.value === 'closed'" class="flex flex-1 items-center justify-center p-6">
      <p class="text-sm text-slate-400">The chat channel was closed.</p>
    </div>

    <template v-else-if="state">
      <fwb-alert
        v-if="channel.actionError.value"
        type="danger"
        border
        class="m-3 shrink-0 px-3 py-2 text-xs"
      >
        <ErrorNote :error="channel.actionError.value" />
      </fwb-alert>

      <!-- Transcript -->
      <div ref="transcriptEl" class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div v-if="state.turnsNextCursor" class="mb-3 text-center">
          <fwb-button
            size="sm"
            color="alternative"
            :loading="channel.loadingOlder.value"
            @click="onLoadOlder"
          >
            Load older turns
          </fwb-button>
        </div>

        <div class="mx-auto max-w-3xl space-y-3">
          <ChatTurn
            v-for="turn in state.turns"
            :key="turn.id"
            :turn="turn"
            :agent-names="agentNames"
          />
          <ChatTurn
            v-if="state.activeTurn"
            :key="state.activeTurn.id"
            :turn="state.activeTurn"
            :actions="channel"
            :writable="answerable"
            :agent-names="agentNames"
            active
          />
          <p
            v-if="!state.turns.length && !state.activeTurn"
            class="py-12 text-center text-sm text-slate-400"
          >
            No turns yet — send the first message below.
          </p>
        </div>
      </div>

      <!-- Pending steering / queued messages -->
      <div v-if="steering || queued.length" class="shrink-0 space-y-1.5 px-4 pb-1">
        <div
          v-if="steering"
          class="flex items-start gap-2 rounded-lg border border-purple-200 bg-purple-50 px-3 py-1.5"
        >
          <span class="shrink-0 text-[10px] font-medium uppercase tracking-wide text-purple-600">
            steering
          </span>
          <p class="flex-1 whitespace-pre-wrap text-xs text-slate-700">{{ steering.message.text }}</p>
          <fwb-button size="sm" color="alternative" @click="channel.removePending('steering', steering.id)">
            ✕
          </fwb-button>
        </div>
        <div
          v-for="entry in queued"
          :key="entry.id"
          class="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5"
        >
          <span class="shrink-0 text-[10px] font-medium uppercase tracking-wide text-slate-400">
            queued
          </span>
          <p class="flex-1 whitespace-pre-wrap text-xs text-slate-700">{{ entry.message.text }}</p>
          <fwb-button size="sm" color="alternative" @click="channel.removePending('queued', entry.id)">
            ✕
          </fwb-button>
        </div>
      </div>

      <!-- Composer -->
      <div class="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
        <div class="mx-auto max-w-3xl">
          <SelectionBar
            v-model:model-selection="modelSelection"
            v-model:agent-selection="agentSelection"
            :models="models"
            :agents="agents"
            :disabled="!interactive"
          />
          <textarea
            v-model="composerText"
            rows="3"
            class="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-400 focus:outline-none"
            :disabled="!interactive"
            placeholder="Message the agent… (Enter to send · Shift+Enter for a newline)"
            @keydown="onKeydown"
          />
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <fwb-button size="sm" :disabled="!interactive" @click="onSubmit">
              {{ hasActiveTurn ? 'Queue message' : 'Send' }}
            </fwb-button>
            <fwb-button
              v-if="hasActiveTurn"
              size="sm"
              color="alternative"
              :disabled="!interactive"
              @click="onSteer"
            >
              Steer
            </fwb-button>
            <fwb-button v-if="hasActiveTurn" size="sm" color="red" outline @click="channel.cancelTurn()">
              Cancel turn
            </fwb-button>
            <fwb-button
              v-if="resumable && !hasActiveTurn"
              size="sm"
              color="alternative"
              @click="channel.resumeTurn()"
            >
              Resume turn
            </fwb-button>
            <span v-if="channel.pendingSends.value" class="text-xs text-slate-400">sending…</span>
            <span v-if="!interactive" class="text-xs text-slate-400">
              {{ String(state.interactivity ?? 'read-only') === 'hidden' ? 'Hidden chat' : 'Read-only chat' }}
            </span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
