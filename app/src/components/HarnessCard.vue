<script setup lang="ts">
import { computed } from 'vue'
import type { AgentInfo, SessionModelInfo } from '@microsoft/agent-host-protocol'

/** One harness in the catalogue. `AgentInfo` is the spec's name for it. */
const props = defineProps<{ harness: AgentInfo }>()

/** Capability chips derived from the opt-in `AgentCapabilities` presence flags. */
const capabilityChips = computed<string[]>(() => {
  const chips: string[] = []
  const caps = props.harness.capabilities
  if (caps?.multipleChats) {
    chips.push('multi-chat')
    if (caps.multipleChats.fork) chips.push('fork')
    if (caps.multipleChats.sideChat) chips.push('side-chat')
  }
  if (caps?.multipleWorkingDirectories) {
    chips.push('multi-directory')
    if (caps.multipleWorkingDirectories.immutablePrimary) chips.push('immutable primary')
    if (caps.multipleWorkingDirectories.primaryReplacement) chips.push('primary replacement')
  }
  return chips
})

const authNote = computed(() => {
  const resources = props.harness.protectedResources ?? []
  return resources.length
    ? `${resources.length} protected resource${resources.length > 1 ? 's' : ''}`
    : null
})

function formatTokens(n: number | undefined): string | null {
  if (n === undefined) return null
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
}

function modelBadges(model: SessionModelInfo): string[] {
  const badges: string[] = []
  if (model.supportsVision) badges.push('vision')
  const ctx = formatTokens(model.maxContextWindow)
  if (ctx) badges.push(`${ctx} context`)
  const out = formatTokens(model.maxOutputTokens)
  if (out) badges.push(`${out} max out`)
  return badges
}
</script>

<template>
  <article class="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
    <div class="flex items-baseline justify-between gap-2">
      <p class="min-w-0 truncate text-sm font-medium text-slate-900">{{ harness.displayName }}</p>
      <span class="shrink-0 text-[10px] text-slate-400">
        {{ harness.models.length }} model{{ harness.models.length === 1 ? '' : 's' }}
      </span>
    </div>
    <p class="font-mono text-[10px] text-slate-400">{{ harness.provider }}</p>
    <p v-if="harness.description" class="mt-1 text-xs text-slate-500">{{ harness.description }}</p>

    <p v-if="capabilityChips.length || authNote" class="mt-1 text-[10px] text-slate-400">
      {{ [...capabilityChips, ...(authNote ? [authNote] : [])].join(' · ') }}
    </p>

    <ul class="mt-2 space-y-1">
      <li v-for="model in harness.models" :key="model.id" class="rounded-lg bg-slate-50 px-2 py-1">
        <div class="flex items-center gap-1.5">
          <p class="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">{{ model.name }}</p>
          <span
            v-if="model.policyState === 'disabled'"
            class="shrink-0 text-[10px] font-medium text-red-600"
          >
            disabled
          </span>
          <span
            v-else-if="model.policyState === 'unconfigured'"
            class="shrink-0 text-[10px] font-medium text-amber-600"
          >
            unconfigured
          </span>
        </div>
        <p class="truncate font-mono text-[10px] text-slate-400">
          {{ model.id }} · {{ model.provider }}
          <template v-if="modelBadges(model).length">· {{ modelBadges(model).join(' · ') }}</template>
        </p>
      </li>
      <li v-if="!harness.models.length" class="text-[10px] text-slate-400">No models advertised.</li>
    </ul>
  </article>
</template>
