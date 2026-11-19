<script setup lang="ts">
import { computed } from 'vue'
import { FwbInput, FwbSelect, FwbToggle } from 'flowbite-vue'
import type {
  ConfigPropertySchema,
  ConfigSchema,
  JsonPrimitive,
} from '@microsoft/agent-host-protocol'

/**
 * Generated form for a `ConfigSchema` (model options; same shape family as
 * session config). Values are JSON primitives — anything else the schema
 * declares (arrays, objects) cannot ride on `ModelSelection.config`, so those
 * fields are named but not editable and fall back to their defaults.
 */
const props = defineProps<{
  schema: ConfigSchema
  values: Record<string, JsonPrimitive>
}>()
const emit = defineEmits<{ 'update:values': [values: Record<string, JsonPrimitive>] }>()

const rows = computed(() => Object.entries(props.schema.properties))

function isPrimitive(value: unknown): value is JsonPrimitive {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

/** Text shown for a field: the user's value, else the schema default. */
function text(key: string, prop: ConfigPropertySchema): string {
  const value = props.values[key]
  if (value !== undefined && value !== null) return String(value)
  return isPrimitive(prop.default) ? String(prop.default) : ''
}

function set(key: string, value: JsonPrimitive | undefined): void {
  const next = { ...props.values }
  if (value === undefined || value === '') delete next[key]
  else next[key] = value
  emit('update:values', next)
}

function enumOptions(prop: ConfigPropertySchema) {
  return (prop.enum ?? []).map((v, i) => ({
    name: prop.enumLabels?.[i] ?? String(v),
    value: String(v),
  }))
}

function onEnum(key: string, prop: ConfigPropertySchema, raw: string): void {
  const match = (prop.enum ?? []).find((v) => String(v) === raw)
  set(key, match === undefined ? undefined : match)
}

function onNumber(key: string, raw: string | number): void {
  const rawText = String(raw)
  if (rawText === '') return set(key, undefined)
  const parsed = Number(rawText)
  set(key, Number.isNaN(parsed) ? undefined : parsed)
}
</script>

<template>
  <div class="space-y-3">
    <div v-for="[key, prop] in rows" :key="key">
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs font-medium text-slate-700">{{ prop.title || key }}</p>
        <span v-if="prop.readOnly" class="text-[10px] uppercase tracking-wide text-slate-400">
          read-only
        </span>
      </div>
      <p v-if="prop.description" class="mt-0.5 text-[11px] text-slate-400">
        {{ prop.description }}
      </p>

      <fwb-toggle
        v-if="prop.type === 'boolean'"
        wrapper-class="mt-1.5"
        size="sm"
        :model-value="Boolean(values[key] ?? prop.default ?? false)"
        @update:model-value="set(key, $event)"
      />
      <fwb-select
        v-else-if="prop.enum?.length"
        wrapper-class="mt-1.5"
        size="sm"
        :model-value="text(key, prop)"
        @update:model-value="onEnum(key, prop, String($event))"
        :options="enumOptions(prop)"
        placeholder="Default"
        clearable
      />
      <fwb-input
        v-else-if="prop.type === 'number'"
        wrapper-class="mt-1.5"
        size="sm"
        type="number"
        :model-value="text(key, prop)"
        :disabled="prop.readOnly"
        @update:model-value="onNumber(key, String($event))"
      />
      <fwb-input
        v-else-if="prop.type === 'string'"
        wrapper-class="mt-1.5"
        size="sm"
        :model-value="text(key, prop)"
        :disabled="prop.readOnly"
        @update:model-value="set(key, String($event))"
      />
      <p v-else class="mt-1 text-[11px] text-slate-400">
        Structured values aren't editable here — defaults apply.
      </p>
    </div>
  </div>
</template>
