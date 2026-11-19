<script setup lang="ts">
import { computed, onBeforeUnmount, reactive } from 'vue'
import { FwbButton, FwbCheckbox, FwbInput, FwbSelect, FwbToggle } from 'flowbite-vue'
import type {
  ChatInputAnswer,
  ChatInputQuestion,
  ChatInputRequest,
} from '@microsoft/agent-host-protocol'
import { answerFor, type ChatWriteActions, type DraftValue } from '../ahp/chat'

/**
 * Elicitation card: one `InputRequestResponsePart`. While open, question
 * answers sync as drafts (`chat/inputAnswerChanged`) and Accept/Decline/Cancel
 * submits (`chat/inputCompleted`); once resolved the answers show read-only.
 * Only the active turn can be answered — completed turns keep unresolved
 * requests as history.
 */
const props = defineProps<{
  request: ChatInputRequest
  response: string | null
  actions?: ChatWriteActions
  writable?: boolean
}>()

const questions = computed(() => props.request.questions ?? [])
const open = computed(() => props.response === null && props.writable === true && !!props.actions)

// ─── Form state (draft answers) ─────────────────────────────────────────────

function toDraft(answer: ChatInputAnswer): DraftValue | undefined {
  if (!('value' in answer)) return undefined
  const v = answer.value
  switch (String(v.kind)) {
    case 'text':
      return { kind: 'text', value: String((v as { value: string }).value) }
    case 'number':
      return { kind: 'number', value: Number((v as { value: number }).value) }
    case 'boolean':
      return { kind: 'boolean', value: Boolean((v as { value: boolean }).value) }
    case 'selected':
      return { kind: 'selected', value: String((v as { value: string }).value) }
    case 'selected-many':
      return { kind: 'selected-many', value: [...(v as { value: string[] }).value] }
    default:
      return undefined
  }
}

function seedValue(q: ChatInputQuestion): DraftValue | undefined {
  const answered = props.request.answers?.[q.id]
  if (answered) {
    const draft = toDraft(answered)
    if (draft) return draft
  }
  const def: unknown = 'defaultValue' in q ? q.defaultValue : undefined
  switch (String(q.kind)) {
    case 'boolean':
      return def === undefined ? undefined : { kind: 'boolean', value: def === true }
    case 'number':
    case 'integer':
      return typeof def === 'number' ? { kind: 'number', value: def } : undefined
    case 'text':
      return typeof def === 'string' ? { kind: 'text', value: def } : undefined
    default:
      return undefined
  }
}

const drafts = reactive<Record<string, DraftValue | undefined>>({})
for (const q of questions.value) drafts[q.id] = seedValue(q)

/** Debounce text/number edits; toggles and selects sync immediately. */
const timers = new Map<string, ReturnType<typeof setTimeout>>()

function syncAnswer(questionId: string, value: DraftValue | undefined, immediate = false): void {
  drafts[questionId] = value
  const send = (): void => {
    timers.delete(questionId)
    props.actions?.answerInput(
      props.request.id,
      questionId,
      value ? answerFor(value) : undefined,
    )
  }
  const pending = timers.get(questionId)
  if (pending) clearTimeout(pending)
  if (immediate) send()
  else timers.set(questionId, setTimeout(send, 500))
}

onBeforeUnmount(() => {
  for (const timer of timers.values()) clearTimeout(timer)
})

// ─── Per-kind input plumbing ────────────────────────────────────────────────

function textValue(q: ChatInputQuestion): string | number {
  const d = drafts[q.id]
  if (!d) return ''
  return d.kind === 'number' ? d.value : d.kind === 'text' ? d.value : ''
}

function numberKind(q: ChatInputQuestion): boolean {
  return String(q.kind) === 'number' || String(q.kind) === 'integer'
}

function boolValue(q: ChatInputQuestion): boolean {
  const d = drafts[q.id]
  return d?.kind === 'boolean' ? d.value : false
}

function setScalar(q: ChatInputQuestion, raw: string | number | boolean): void {
  if (String(q.kind) === 'boolean') {
    syncAnswer(q.id, { kind: 'boolean', value: raw === true }, true)
    return
  }
  if (numberKind(q)) {
    const n = typeof raw === 'number' ? raw : Number(raw)
    syncAnswer(q.id, raw === '' || Number.isNaN(n) ? undefined : { kind: 'number', value: n })
    return
  }
  syncAnswer(q.id, raw === '' ? undefined : { kind: 'text', value: String(raw) })
}

function selected(q: ChatInputQuestion): string {
  const d = drafts[q.id]
  return d?.kind === 'selected' ? d.value : ''
}

function setSelected(q: ChatInputQuestion, value: string): void {
  syncAnswer(q.id, value ? { kind: 'selected', value } : undefined, true)
}

function multiOn(q: ChatInputQuestion, optId: string): boolean {
  const d = drafts[q.id]
  return d?.kind === 'selected-many' && d.value.includes(optId)
}

function selectOptions(q: ChatInputQuestion): { name: string; value: string }[] {
  const options = (q as { options?: { id: string; label: string }[] }).options ?? []
  return options.map((o) => ({ name: o.label, value: o.id }))
}

function multiOptions(q: ChatInputQuestion): { id: string; label: string }[] {
  return (q as { options?: { id: string; label: string }[] }).options ?? []
}

function toggleMulti(q: ChatInputQuestion, optId: string, on: boolean): void {
  const d = drafts[q.id]
  const current = d?.kind === 'selected-many' ? d.value : []
  const next = on
    ? [...new Set([...current, optId])]
    : current.filter((x) => x !== optId)
  syncAnswer(q.id, next.length ? { kind: 'selected-many', value: next } : undefined, true)
}

const missingRequired = computed(() =>
  questions.value.some((q) => q.required && drafts[q.id] === undefined),
)

function submit(response: 'accept' | 'decline' | 'cancel'): void {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  const answers: Record<string, ChatInputAnswer> = {}
  if (response === 'accept') {
    for (const q of questions.value) {
      const d = drafts[q.id]
      if (d) answers[q.id] = answerFor(d, true)
    }
  }
  props.actions?.completeInput(
    props.request.id,
    response,
    Object.keys(answers).length ? answers : undefined,
  )
}

// ─── Resolved-state display ─────────────────────────────────────────────────

const responseLabel = computed(() => {
  switch (props.response) {
    case 'accept':
      return 'answered'
    case 'decline':
      return 'declined'
    default:
      return 'cancelled'
  }
})

function displayValue(q: ChatInputQuestion, answer: ChatInputAnswer): string {
  if (!('value' in answer)) return 'skipped'
  const v = answer.value
  const labelOf = (id: string): string =>
    (q as { options?: { id: string; label: string }[] }).options?.find((o) => o.id === id)?.label ?? id
  switch (String(v.kind)) {
    case 'boolean':
      return (v as { value: boolean }).value ? 'yes' : 'no'
    case 'selected':
      return labelOf(String((v as { value: string }).value))
    case 'selected-many':
      return (v as { value: string[] }).value.map(labelOf).join(', ')
    default:
      return String((v as { value: string | number }).value)
  }
}
</script>

<template>
  <div class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2">
    <div class="flex items-center gap-2 text-xs">
      <span class="font-medium text-amber-700">Input requested</span>
      <span v-if="response" class="text-slate-500">{{ responseLabel }}</span>
    </div>
    <p class="mt-1.5 text-sm text-slate-800">{{ request.message }}</p>
    <p v-if="request.url" class="mt-1 text-xs">
      <a :href="request.url" target="_blank" rel="noopener" class="text-indigo-600 underline">
        {{ request.url }}
      </a>
    </p>

    <!-- Questions: form while open, read-only values once resolved -->
    <ul class="mt-2 space-y-2.5">
      <li v-for="q in questions" :key="q.id">
        <p class="text-xs font-medium text-slate-700">
          {{ q.title ?? q.id }}
          <span v-if="q.required" class="font-normal text-slate-400">· required</span>
        </p>
        <p class="mt-0.5 text-xs text-slate-600">{{ q.message }}</p>

        <template v-if="open">
          <fwb-toggle
            v-if="String(q.kind) === 'boolean'"
            wrapper-class="mt-1"
            size="sm"
            :model-value="boolValue(q)"
            @update:model-value="setScalar(q, $event === true)"
          />
          <fwb-select
            v-else-if="String(q.kind) === 'single-select'"
            wrapper-class="mt-1"
            size="sm"
            :model-value="selected(q)"
            @update:model-value="setSelected(q, String($event))"
            :options="selectOptions(q)"
            placeholder="Choose…"
            clearable
          />
          <div
            v-else-if="String(q.kind) === 'multi-select'"
            class="mt-1 flex flex-wrap gap-x-4 gap-y-1"
          >
            <fwb-checkbox
              v-for="opt in multiOptions(q)"
              :key="opt.id"
              :label="opt.label"
              :model-value="multiOn(q, opt.id)"
              @update:model-value="toggleMulti(q, opt.id, $event === true)"
            />
          </div>
          <fwb-input
            v-else
            wrapper-class="mt-1"
            size="sm"
            :type="numberKind(q) ? 'number' : 'text'"
            :model-value="String(textValue(q))"
            @update:model-value="setScalar(q, String($event))"
          />
        </template>
        <p v-else-if="request.answers?.[q.id]" class="mt-1 text-sm text-slate-800">
          {{ displayValue(q, request.answers[q.id]) }}
        </p>
        <p v-else class="mt-1 text-xs italic text-slate-400">not answered</p>
      </li>
    </ul>

    <!-- Submission -->
    <div v-if="open" class="mt-3 flex flex-wrap items-center gap-2">
      <fwb-button size="sm" :disabled="missingRequired" @click="submit('accept')">
        Accept
      </fwb-button>
      <fwb-button size="sm" color="alternative" @click="submit('decline')">Decline</fwb-button>
      <fwb-button size="sm" color="alternative" @click="submit('cancel')">Cancel</fwb-button>
    </div>
  </div>
</template>
