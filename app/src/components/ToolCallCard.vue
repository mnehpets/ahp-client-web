<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FwbButton, FwbTextarea } from 'flowbite-vue'
import type {
  ConfirmationOption,
  ToolCallState,
  ToolResultContent,
} from '@microsoft/agent-host-protocol'
import { describeErrorInfo } from '../ahp/errors'
import {
  textOf,
  toolCallStatusLabel,
  ToolCallStatuses,
  type ChatWriteActions,
} from '../ahp/chat'
import ErrorNote from './ErrorNote.vue'

const props = defineProps<{
  toolCall: ToolCallState
  turnId: string
  actions?: ChatWriteActions
  /** Live turn the user may answer (includes read-only chats): approvals are offered. */
  writable?: boolean
}>()

const statusText = computed(() => {
  switch (String(props.toolCall.status)) {
    case ToolCallStatuses.Completed:
      return 'text-emerald-600'
    case ToolCallStatuses.Cancelled:
      return 'text-red-600'
    case ToolCallStatuses.PendingConfirmation:
    case ToolCallStatuses.PendingResultConfirmation:
      return 'text-amber-600'
    case ToolCallStatuses.AuthRequired:
      return 'text-red-600'
    case ToolCallStatuses.Running:
      return 'text-indigo-600'
    default:
      return 'text-slate-500'
  }
})

const invocation = computed(() => {
  const tc = props.toolCall
  return 'invocationMessage' in tc && tc.invocationMessage ? textOf(tc.invocationMessage) : null
})

const partialInput = computed(() =>
  'partialInput' in props.toolCall ? props.toolCall.partialInput : undefined,
)

const toolInput = computed(() => {
  const tc = props.toolCall
  if (!('toolInput' in tc) || tc.toolInput === undefined) return null
  return typeof tc.toolInput === 'string'
    ? tc.toolInput
    : `${tc.toolInput.uri}${tc.toolInput.sizeHint !== undefined ? ` (${tc.toolInput.sizeHint} bytes)` : ''}`
})

/** Result-bearing states (`completed` / `pending-result-confirmation`). */
const result = computed(() => ('success' in props.toolCall ? props.toolCall : null))

/** The result's error, labeled with its provenance (`harness` — tunneled). */
const resultError = computed(() =>
  result.value?.error ? describeErrorInfo(result.value.error) : null,
)

const cancelled = computed(() => ('reason' in props.toolCall ? props.toolCall : null))

const options = computed(() =>
  'options' in props.toolCall ? (props.toolCall.options ?? []) : [],
)

/** Pre-rendered risk assessment line (`pending-confirmation` tool calls). */
const riskLine = computed(() => {
  const risk = 'riskAssessment' in props.toolCall ? props.toolCall.riskAssessment : undefined
  if (!risk) return null
  if (!('safety' in risk)) return 'Risk assessment: loading…'
  return `Risk assessment: safety ${Math.round(risk.safety * 100)}% — ${textOf(risk.reason)}`
})

// ─── Approvals ──────────────────────────────────────────────────────────────

const canConfirm = computed(
  () =>
    props.writable === true &&
    !!props.actions &&
    String(props.toolCall.status) === ToolCallStatuses.PendingConfirmation,
)
const canConfirmResult = computed(
  () =>
    props.writable === true &&
    !!props.actions &&
    String(props.toolCall.status) === ToolCallStatuses.PendingResultConfirmation,
)

/** `editable` + inline input: the user may revise parameters before approving. */
const editableInput = computed(() => {
  const tc = props.toolCall
  return 'editable' in tc && tc.editable && typeof tc.toolInput === 'string' ? tc.toolInput : null
})
const inputDraft = ref('')
watch(
  editableInput,
  (value) => {
    inputDraft.value = value ?? ''
  },
  { immediate: true },
)
const inputEdited = computed(
  () => editableInput.value !== null && inputDraft.value !== editableInput.value,
)

function approve(option?: ConfirmationOption): void {
  if (!props.actions) return
  props.actions.confirmToolCall(props.turnId, props.toolCall.toolCallId, {
    ...(inputEdited.value ? { editedToolInput: inputDraft.value } : {}),
    ...(option ? { selectedOptionId: option.id } : {}),
  })
}

function deny(option?: ConfirmationOption): void {
  if (!props.actions) return
  props.actions.denyToolCall(props.turnId, props.toolCall.toolCallId, {
    ...(option ? { selectedOptionId: option.id } : {}),
  })
}

function choose(option: ConfirmationOption): void {
  if (String(option.kind) === 'approve') approve(option)
  else deny(option)
}

function contentSummary(item: ToolResultContent): string {
  const kind = String(item.type)
  if (kind === 'text') return (item as { text: string }).text
  if (kind === 'fileEdit') {
    const diff = (item as { diff?: { added?: number; removed?: number } }).diff
    return diff ? `edit: +${diff.added ?? 0} −${diff.removed ?? 0} lines` : 'file edit'
  }
  if (kind === 'terminal') {
    const t = item as { title: string; result?: { preview?: string; exitCode?: number } }
    return `${t.title}${t.result?.exitCode !== undefined ? ` (exit ${t.result.exitCode})` : ''}`
  }
  if (kind === 'subagent') return `subagent: ${(item as { title: string }).title}`
  if (kind === 'resource') return (item as { uri: string }).uri
  return kind
}
</script>

<template>
  <div class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
    <div class="flex flex-wrap items-baseline gap-x-2">
      <p class="text-sm font-medium text-slate-800">{{ toolCall.displayName || toolCall.toolName }}</p>
      <p class="text-xs font-medium" :class="statusText">{{ toolCallStatusLabel(toolCall.status) }}</p>
    </div>

    <p v-if="toolCall.intention" class="mt-1.5 text-xs italic text-slate-500">
      {{ toolCall.intention }}
    </p>
    <p v-if="invocation" class="mt-1 text-sm text-slate-700">{{ invocation }}</p>

    <!-- Input still streaming in -->
    <pre
      v-if="partialInput"
      class="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600"
      >{{ partialInput }}</pre
    >

    <!-- Complete input (or editable draft before approval) -->
    <fwb-textarea
      v-if="editableInput !== null && canConfirm"
      v-model="inputDraft"
      :rows="4"
      wrapper-class="mt-1.5"
      textarea-class="font-mono text-xs"
    />
    <pre
      v-else-if="toolInput"
      class="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600"
      >{{ toolInput }}</pre
    >

    <!-- Confirmation: server-provided options replace plain approve/deny -->
    <div v-if="canConfirm" class="mt-2 flex flex-wrap items-center gap-2">
      <template v-if="options.length">
        <fwb-button
          v-for="option in options"
          :key="option.id"
          size="sm"
          color="alternative"
          @click="choose(option)"
        >
          {{ option.label }}
        </fwb-button>
      </template>
      <template v-else>
        <fwb-button size="sm" @click="approve()">Approve</fwb-button>
        <fwb-button size="sm" color="red" outline @click="deny()">Deny</fwb-button>
      </template>
      <span v-if="inputEdited" class="text-[10px] text-slate-400">edited input will be sent</span>
    </div>
    <p v-else-if="options.length" class="mt-2 text-xs text-slate-500">
      Options:
      <template v-for="(option, index) in options" :key="option.id">
        <span :class="String(option.kind) === 'approve' ? 'text-emerald-600' : 'text-red-600'">
          {{ option.label }}</span><template v-if="index < options.length - 1"> · </template>
      </template>
    </p>

    <!-- Result confirmation gate -->
    <div v-if="canConfirmResult" class="mt-2 flex flex-wrap items-center gap-2">
      <fwb-button
        size="sm"
        @click="actions?.confirmToolResult(turnId, toolCall.toolCallId, true)"
      >
        Accept result
      </fwb-button>
      <fwb-button
        size="sm"
        color="red"
        outline
        @click="actions?.confirmToolResult(turnId, toolCall.toolCallId, false)"
      >
        Reject result
      </fwb-button>
    </div>

    <p v-if="riskLine" class="mt-1.5 text-xs text-slate-500">{{ riskLine }}</p>

    <!-- Result -->
    <template v-if="result">
      <p class="mt-1.5 text-sm" :class="result.success ? 'text-emerald-700' : 'text-red-700'">
        {{ textOf(result.pastTenseMessage) }}
      </p>
      <ul v-if="result.content?.length" class="mt-1 space-y-1">
        <li
          v-for="(item, index) in result.content"
          :key="index"
          class="max-h-32 overflow-auto whitespace-pre-wrap rounded bg-white px-2 py-1 font-mono text-xs text-slate-600"
        >
          {{ contentSummary(item) }}
        </li>
      </ul>
      <p v-if="resultError" class="mt-1 text-xs text-red-600">
        <ErrorNote :error="resultError" />
      </p>
    </template>

    <!-- Cancellation -->
    <template v-if="cancelled">
      <p class="mt-1.5 text-sm text-red-700">
        Cancelled — {{ String(cancelled.reason) }}
        <span v-if="cancelled.reasonMessage">: {{ textOf(cancelled.reasonMessage) }}</span>
      </p>
    </template>
  </div>
</template>
