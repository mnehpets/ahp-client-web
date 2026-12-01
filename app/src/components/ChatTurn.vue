<script setup lang="ts">
import { computed } from 'vue'
import { FwbAlert } from 'flowbite-vue'
import type {
  ActiveTurn,
  ChatInputRequest,
  MarkdownResponsePart,
  ReasoningResponsePart,
  ResponsePart,
  ToolCallState,
  Turn,
} from '@microsoft/agent-host-protocol'
import { describeErrorInfo, type DescribedError } from '../ahp/errors'
import {
  textOf,
  toolCallOf,
  turnStateLabel,
  type ChatWriteActions,
} from '../ahp/chat'
import { formatTimestamp } from '../lib/format'
import { renderMarkdown } from '../lib/markdown'
import ErrorNote from './ErrorNote.vue'
import InputRequestCard from './InputRequestCard.vue'
import ToolCallCard from './ToolCallCard.vue'

const props = defineProps<{
  turn: Turn | ActiveTurn
  active?: boolean
  /** Write path for approvals/answers; offered only on the live turn. */
  actions?: ChatWriteActions
  /** The user may answer this live turn: confirmation/answer UI is interactive. */
  writable?: boolean
  /** Custom-agent display names (`AgentSelection.uri` → name) for the meta line. */
  agentNames?: Record<string, string>
}>()

/** Pre-narrowed rows so the template never touches union fields directly. */
type PartRow =
  | { kind: 'markdown'; id: string; html: string }
  | { kind: 'reasoning'; id: string; text: string }
  | { kind: 'toolCall'; id: string; toolCall: ToolCallState }
  | { kind: 'systemNotification'; id: string; text: string }
  | {
      kind: 'inputRequest'
      id: string
      request: ChatInputRequest
      response: string | null
    }
  | { kind: 'error'; id: string; error: DescribedError; resumable: boolean }
  | { kind: 'contentRef'; id: string; uri: string; hint: string }
  | { kind: 'other'; id: string; text: string }

function describePart(part: ResponsePart, index: number): PartRow {
  switch (String(part.kind)) {
    case 'markdown': {
      const p = part as MarkdownResponsePart
      return { kind: 'markdown', id: p.id, html: renderMarkdown(p.content) }
    }
    case 'reasoning': {
      const p = part as ReasoningResponsePart
      return { kind: 'reasoning', id: p.id, text: p.content }
    }
    case 'toolCall': {
      const toolCall = toolCallOf(part)
      return {
        kind: 'toolCall',
        id: toolCall?.toolCallId ?? `part-${index}`,
        toolCall: toolCall as ToolCallState,
      }
    }
    case 'systemNotification': {
      const p = part as { content: Parameters<typeof textOf>[0] }
      return { kind: 'systemNotification', id: `part-${index}`, text: textOf(p.content) }
    }
    case 'inputRequest': {
      const p = part as { request: ChatInputRequest; response?: unknown }
      return {
        kind: 'inputRequest',
        id: p.request.id,
        request: p.request,
        response: p.response === undefined ? null : String(p.response),
      }
    }
    case 'error': {
      const p = part as { error: { errorType: string; message: string }; resumable?: boolean }
      return {
        kind: 'error',
        id: `part-${index}`,
        error: describeErrorInfo(p.error),
        resumable: p.resumable === true,
      }
    }
    case 'contentRef': {
      const p = part as { uri: string; sizeHint?: number; contentType?: string }
      return {
        kind: 'contentRef',
        id: `part-${index}`,
        uri: p.uri,
        hint: [p.contentType, p.sizeHint !== undefined ? `${p.sizeHint} bytes` : null]
          .filter(Boolean)
          .join(' · '),
      }
    }
    default:
      return { kind: 'other', id: `part-${index}`, text: JSON.stringify(part) }
  }
}

const message = computed(() => props.turn.message)
const rows = computed(() => props.turn.responseParts.map(describePart))
/** `Turn` only — `null` while the turn is still active. */
const finished = computed(() => ('state' in props.turn ? props.turn : null))
const originLabel = computed(() => String(message.value.origin.kind))
const usage = computed(() => props.turn.usage ?? null)

/** Quiet meta line: what the message was sent with, then when it started. */
const metaParts = computed(() => {
  const parts: string[] = []
  if (originLabel.value !== 'user') parts.push(originLabel.value)
  const m = message.value
  if (m.model?.id) parts.push(m.model.id)
  if (m.agent?.uri) parts.push(props.agentNames?.[m.agent.uri] ?? m.agent.uri)
  if (props.turn.startedAt) parts.push(formatTimestamp(props.turn.startedAt))
  return parts
})
</script>

<template>
  <article class="rounded-2xl border bg-white px-4 py-3" :class="active ? 'border-indigo-200' : 'border-slate-200'">
    <!-- Initiating message: a tinted, indented bubble for the user
         (self-evident, no label), flush with a quiet origin label for
         anything else -->
    <div
      class="rounded-2xl px-3.5 py-2"
      :class="originLabel === 'user' ? 'ml-5 bg-indigo-50' : 'bg-slate-50'"
    >
      <p class="whitespace-pre-wrap text-sm text-slate-800">{{ message.text }}</p>
      <p v-if="metaParts.length" class="mt-1 text-[10px] text-slate-400">
        {{ metaParts.join(' · ') }}
      </p>
    </div>

    <!-- Streamed response parts -->
    <div v-if="rows.length" class="mt-3 space-y-2">
      <template v-for="row in rows" :key="row.id">
        <div
          v-if="row.kind === 'markdown'"
          class="prose-chat text-sm text-slate-800"
          v-html="row.html"
        />

        <details v-else-if="row.kind === 'reasoning'" class="rounded-lg bg-amber-50 px-3 py-2">
          <summary class="cursor-pointer text-xs font-medium uppercase tracking-wide text-amber-700">
            Thinking
          </summary>
          <p class="mt-1.5 whitespace-pre-wrap text-xs text-amber-900">{{ row.text }}</p>
        </details>

        <ToolCallCard
          v-else-if="row.kind === 'toolCall'"
          :tool-call="row.toolCall"
          :turn-id="turn.id"
          :actions="actions"
          :writable="active === true && writable === true"
        />

        <p
          v-else-if="row.kind === 'systemNotification'"
          class="rounded-lg bg-slate-50 px-3 py-1.5 text-xs italic text-slate-500"
        >
          {{ row.text }}
        </p>

        <InputRequestCard
          v-else-if="row.kind === 'inputRequest'"
          :request="row.request"
          :response="row.response"
          :actions="actions"
          :writable="active === true && writable === true"
        />

        <fwb-alert v-else-if="row.kind === 'error'" type="danger" border class="px-3 py-2">
          <template #title>
            <p class="text-xs font-medium">
              Error<template v-if="row.resumable"> · resumable</template>
            </p>
          </template>
          <p class="mt-1.5 text-sm">
            <ErrorNote :error="row.error" />
          </p>
        </fwb-alert>

        <div v-else-if="row.kind === 'contentRef'" class="rounded-lg bg-slate-50 px-3 py-1.5">
          <p class="text-xs font-medium text-slate-500">contentRef</p>
          <p class="mt-1 break-all font-mono text-xs text-slate-500">
            {{ row.uri }}<template v-if="row.hint"> · {{ row.hint }}</template>
          </p>
        </div>

        <pre v-else class="overflow-auto rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-500">{{ row.text }}</pre>
      </template>
    </div>

    <!-- Turn footer: quiet text; the end state is only worth naming when
         abnormal — a normal completion says nothing. -->
    <footer v-if="finished" class="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
      <span
        v-if="String(finished.state) !== 'complete'"
        class="font-medium"
        :class="String(finished.state) === 'error' ? 'text-red-600' : 'text-slate-500'"
      >
        {{ turnStateLabel(finished.state) }}
      </span>
      <span v-if="finished.duration !== undefined">{{ (finished.duration / 1000).toFixed(1) }}s</span>
      <template v-if="usage">
        <span v-if="usage.model">{{ usage.model }}</span>
        <span v-if="usage.inputTokens !== undefined">in {{ usage.inputTokens }}</span>
        <span v-if="usage.outputTokens !== undefined">out {{ usage.outputTokens }}</span>
      </template>
    </footer>
  </article>
</template>

<style scoped>
/*
 * Rendered agent markdown (sanitized `v-html`). Its elements don't carry the
 * scope attribute, hence `:deep()`; Tailwind utilities via `@apply` wherever
 * one exists. `@reference` points `@apply` at the app's Tailwind entry.
 */
@reference '../style.css';

.prose-chat :deep(:where(p, ul, ol, pre, blockquote)) {
  @apply my-2;
}
.prose-chat :deep(:where(ul, ol)) {
  @apply pl-5;
}
.prose-chat :deep(ul) {
  @apply list-disc;
}
.prose-chat :deep(ol) {
  @apply list-decimal;
}
.prose-chat :deep(:where(h1, h2, h3, h4)) {
  @apply mt-3 mb-1.5 font-semibold;
}
.prose-chat :deep(h1) {
  @apply text-[1.15em];
}
.prose-chat :deep(h2) {
  @apply text-[1.08em];
}
.prose-chat :deep(code) {
  @apply rounded bg-slate-100 px-1.5 py-px text-[0.85em];
}
.prose-chat :deep(pre) {
  @apply overflow-x-auto rounded-lg bg-slate-100 px-3 py-2.5;
}
.prose-chat :deep(pre code) {
  @apply bg-transparent p-0;
}
.prose-chat :deep(a) {
  @apply text-violet-700 underline;
}
.prose-chat :deep(blockquote) {
  @apply border-l-[3px] border-slate-300 pl-3 text-slate-500;
}
.prose-chat :deep(hr) {
  @apply my-3 border-slate-200;
}
</style>
