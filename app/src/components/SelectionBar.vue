<script setup lang="ts">
import { computed, ref } from 'vue'
import { FwbButton, FwbModal, FwbSelect } from 'flowbite-vue'
import type {
  AgentSelection,
  ConfigSchema,
  JsonPrimitive,
  ModelSelection,
  SessionModelInfo,
} from '@microsoft/agent-host-protocol'
import type { AgentOption } from '../ahp/session'
import ConfigForm from './ConfigForm.vue'

/**
 * Per-message model/agent selectors (top of the composer). Selection rides on
 * the message itself — `Message.model` / `Message.agent` — so it may change
 * every turn. A custom agent that pins a model wins: the model select then
 * shows the pin, disabled.
 */
const props = defineProps<{
  models: SessionModelInfo[]
  agents: AgentOption[]
  modelSelection: ModelSelection | null
  agentSelection: AgentSelection | null
  disabled?: boolean
}>()
const emit = defineEmits<{
  'update:modelSelection': [model: ModelSelection | null]
  'update:agentSelection': [agent: AgentSelection | null]
}>()

const selectableAgents = computed(() => props.agents.filter((a) => a.selectable))

/** The selected agent pins a model — the picker then shows it, disabled. */
const pinnedModelId = computed(
  () => props.agents.find((a) => a.uri === props.agentSelection?.uri)?.model ?? null,
)
const effectiveModelId = computed(() => pinnedModelId.value ?? props.modelSelection?.id ?? '')

const modelOptions = computed(() => props.models.map((m) => ({ name: m.name, value: m.id })))
const agentOptionsList = computed(() =>
  selectableAgents.value.map((a) => ({ name: a.name, value: a.uri })),
)

const configSchema = computed<ConfigSchema | null>(() => {
  if (pinnedModelId.value) return null
  return props.models.find((m) => m.id === props.modelSelection?.id)?.configSchema ?? null
})
const hasConfig = computed(() => Object.keys(configSchema.value?.properties ?? {}).length > 0)

// ─── Model options form (resolved into `ModelSelection.config`) ──────────────

const optionsOpen = ref(false)
const configDraft = ref<Record<string, JsonPrimitive>>({})

function defaultsOf(schema: ConfigSchema): Record<string, JsonPrimitive> {
  const out: Record<string, JsonPrimitive> = {}
  for (const [key, prop] of Object.entries(schema.properties)) {
    const d: unknown = prop.default
    if (d === null || ['string', 'number', 'boolean'].includes(typeof d)) {
      out[key] = d as JsonPrimitive
    }
  }
  return out
}

function openOptions(): void {
  const schema = configSchema.value
  if (!schema) return
  configDraft.value = { ...defaultsOf(schema), ...(props.modelSelection?.config ?? {}) }
  optionsOpen.value = true
}

function applyConfig(): void {
  const id = props.modelSelection?.id
  if (id) {
    emit(
      'update:modelSelection',
      Object.keys(configDraft.value).length
        ? { id, config: configDraft.value }
        : { id },
    )
  }
  optionsOpen.value = false
}

function onModel(raw: string): void {
  // Config is model-specific — a new model starts from its own defaults.
  emit('update:modelSelection', raw ? { id: raw } : null)
}

function onAgent(raw: string): void {
  emit('update:agentSelection', raw ? { uri: raw } : null)
}
</script>

<template>
  <div
    v-if="modelOptions.length || agentOptionsList.length"
    class="mb-2 flex flex-wrap items-center gap-2"
  >
    <fwb-select
      v-if="modelOptions.length"
      :model-value="effectiveModelId"
      :options="modelOptions"
      placeholder="Default model"
      size="sm"
      wrapper-class="w-44"
      aria-label="Model"
      :disabled="disabled || !!pinnedModelId"
      @update:model-value="onModel(String($event))"
      clearable
    />
    <fwb-button v-if="hasConfig" size="sm" color="alternative" :disabled="disabled" @click="openOptions">
      Options
    </fwb-button>
    <fwb-select
      v-if="agentOptionsList.length"
      :model-value="agentSelection?.uri ?? ''"
      :options="agentOptionsList"
      placeholder="Default agent"
      size="sm"
      wrapper-class="w-40"
      aria-label="Agent"
      :disabled="disabled"
      @update:model-value="onAgent(String($event))"
      clearable
    />
    <span v-if="pinnedModelId" class="text-[10px] text-slate-400">model pinned by agent</span>
  </div>

  <fwb-modal
    v-if="optionsOpen"
    size="lg"
    focus-trap
    header-class="border-b border-slate-200 px-5 py-3"
    body-class="px-5 py-4"
    @close="optionsOpen = false"
  >
    <template #header>
      <h2 class="text-sm font-semibold text-slate-900">
        Model options — {{ models.find((m) => m.id === effectiveModelId)?.name ?? effectiveModelId }}
      </h2>
    </template>
    <template #body>
      <ConfigForm
        v-if="configSchema"
        :schema="configSchema"
        :values="configDraft"
        @update:values="configDraft = $event"
      />
      <div class="mt-4 flex justify-end">
        <fwb-button size="sm" @click="applyConfig">Apply</fwb-button>
      </div>
    </template>
  </fwb-modal>
</template>
