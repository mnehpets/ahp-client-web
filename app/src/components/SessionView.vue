<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { FwbSelect, FwbSpinner } from 'flowbite-vue'
import type {
  ChatSummary,
  SessionModelInfo,
  SessionState,
  SessionSummary,
} from '@microsoft/agent-host-protocol'
import {
  agentOptions,
  sessionStatusFlags,
  type AgentOption,
  type SessionChannelStore,
} from '../ahp/session'
import { chatLabel } from '../ahp/chat'
import { useConnection } from '../composables/useConnection'
import { useRootChannel } from '../composables/useRootChannel'
import ChatView from './ChatView.vue'
import ErrorNote from './ErrorNote.vue'
import SessionInspector from './SessionInspector.vue'

const props = defineProps<{ sessionUri: string | null }>()
const emit = defineEmits<{ closed: [] }>()

// Shell: owns the session channel for the selected session and lays out the
// chat-first workspace. The header carries the session identity + activity;
// the chat switcher only speaks in roles (Main/Side/…) plus titles that add
// information. Session details live in an inline disclosure under the chat
// header (session scope); host info is app-level chrome in App.vue.
const connection = useConnection()
const { disposeSession, sessions } = connection

const channel = shallowRef<SessionChannelStore | null>(null)
const selectedChatUri = ref('')

watch(
  () => props.sessionUri,
  (uri, old) => {
    if (old) connection.closeSession(old)
    selectedChatUri.value = ''
    channel.value = uri ? connection.openSession(uri) : null
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  if (props.sessionUri) connection.closeSession(props.sessionUri)
})

const state = computed<SessionState | null>(() => channel.value?.state.value ?? null)
const channelStatus = computed(() => channel.value?.status.value ?? 'loading')
const channelError = computed(() => channel.value?.error.value ?? null)

const summary = computed<SessionSummary | null>(
  () => sessions.value.find((s) => s.resource === props.sessionUri) ?? null,
)

// Per-message settings: the bound harness's model catalogue + the session's
// custom agents (the session is permanently bound to its harness).
const { harnesses } = useRootChannel()
const models = computed<SessionModelInfo[]>(
  () =>
    harnesses.value.find((h) => h.provider === (summary.value?.provider ?? state.value?.provider))
      ?.models ?? [],
)
const agents = computed<AgentOption[]>(() => (state.value ? agentOptions(state.value) : []))
const actionError = computed(() => channel.value?.actionError.value ?? null)

function onToggleCustomization(id: string): void {
  channel.value?.toggleCustomization(id)
}

// Being viewed means read: while the session is open in the workspace, any
// unread state is cleared via `session/isReadChanged` — which also covers live
// activity re-marking it unread while the user watches it.
const shouldMarkRead = computed(
  () =>
    channelStatus.value === 'open' &&
    !!summary.value &&
    !sessionStatusFlags(summary.value.status).isRead,
)
watch(shouldMarkRead, (mark) => {
  if (mark) channel.value?.markRead()
})

// ─── Chat selection: default chat first, switchable from the header ─────────

const chats = computed<ChatSummary[]>(() => state.value?.chats ?? [])

watch([chats, () => props.sessionUri], () => {
  if (!chats.value.some((c) => c.resource === selectedChatUri.value)) {
    selectedChatUri.value = state.value?.defaultChat ?? chats.value[0]?.resource ?? ''
  }
})

const activeChat = computed<ChatSummary | null>(
  () => chats.value.find((c) => c.resource === selectedChatUri.value) ?? null,
)
const chatOptions = computed(() =>
  chats.value.map((c) => ({
    name: chatLabel(c, state.value?.defaultChat, summary.value?.title),
    value: c.resource,
  })),
)

const disposing = ref(false)

async function onDispose(): Promise<void> {
  if (!props.sessionUri) return
  disposing.value = true
  try {
    await disposeSession(props.sessionUri)
    emit('closed')
  } finally {
    disposing.value = false
  }
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col">
    <!-- Nothing selected: the chat area is the hero, so this is the whole view -->
    <div
      v-if="!sessionUri"
      class="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center"
    >
      <div
        class="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-100 text-xl font-bold text-indigo-600"
      >
        A
      </div>
      <p class="text-sm font-medium text-slate-700">Pick a session to start chatting</p>
      <p class="max-w-xs text-xs text-slate-400">
        Sessions live on the host — select one on the left, or create a new one.
      </p>
    </div>

    <div
      v-else-if="channelStatus === 'loading'"
      class="flex flex-1 items-center justify-center gap-3 text-slate-500"
    >
      <fwb-spinner size="6" />
      <p class="text-sm">Opening the session…</p>
    </div>

    <div
      v-else-if="channelStatus === 'error' && channelError"
      class="flex flex-1 items-center justify-center p-10"
    >
      <p class="text-sm text-red-600">
        Session channel error: <ErrorNote :error="channelError" />
      </p>
    </div>

    <template v-else-if="state">
      <!-- Chat header: what session/chat am I in -->
      <header
        class="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2"
      >
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-slate-900">
            {{ summary?.title ?? sessionUri }}
          </p>
          <p class="truncate text-xs text-slate-500">
            {{ activeChat?.activity ?? summary?.activity ?? '' }}
          </p>
        </div>

        <fwb-select
          v-if="chatOptions.length"
          v-model="selectedChatUri"
          :options="chatOptions"
          placeholder="Choose…"
          size="sm"
          wrapper-class="w-44"
          aria-label="Chat"
        />
      </header>

      <!-- Session details: occasional reference info, in the session's own scope -->
      <details class="group shrink-0 border-b border-slate-100 bg-white">
        <summary
          class="flex cursor-pointer list-none items-center gap-1.5 px-4 py-1.5 text-xs text-slate-400 hover:text-slate-600 [&::-webkit-details-marker]:hidden"
        >
          <span class="inline-block text-[9px] transition-transform group-open:rotate-90">▶</span>
          Session details
        </summary>
        <div class="max-h-[24rem] overflow-y-auto border-t border-slate-100">
          <p v-if="actionError" class="px-4 pt-3 text-xs text-red-600">
            <ErrorNote :error="actionError" />
          </p>
          <SessionInspector
            v-if="summary"
            :summary="summary"
            :state="state"
            :disposing="disposing"
            @dispose="onDispose"
            @toggle-customization="onToggleCustomization"
          />
          <p v-else class="p-4 text-xs text-slate-400">Session metadata not loaded yet.</p>
        </div>
      </details>

      <!-- The chat itself -->
      <ChatView
        v-if="activeChat"
        :key="activeChat.resource"
        :uri="activeChat.resource"
        :chat="activeChat"
        :models="models"
        :agents="agents"
        class="min-h-0 flex-1"
      />
      <div v-else class="flex flex-1 items-center justify-center p-10 text-sm text-slate-400">
        This session has no chats yet.
      </div>
    </template>

    <div v-else class="flex flex-1 items-center justify-center p-10 text-sm text-slate-500">
      Session not found.
    </div>
  </section>
</template>
