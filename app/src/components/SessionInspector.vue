<script setup lang="ts">
import { computed } from 'vue'
import { FwbAlert, FwbToggle } from 'flowbite-vue'
import type { SessionState, SessionSummary } from '@microsoft/agent-host-protocol'
import { describeErrorInfo } from '../ahp/errors'
import {
  childrenOf,
  customizationEnabled,
  customizationTypeLabel,
  inputRequestKindLabel,
  inputRequestSummary,
  sessionLifecycleLabel,
} from '../ahp/session'
import { chatLabel } from '../ahp/chat'
import { formatRelativeTime, formatTimestamp } from '../lib/format'
import ErrorNote from './ErrorNote.vue'

const props = defineProps<{
  summary: SessionSummary
  state: SessionState
}>()
const emit = defineEmits<{ toggleCustomization: [id: string] }>()

const lifecycleBadge = computed(() => {
  const label = sessionLifecycleLabel(props.state.lifecycle)
  if (label === 'failed') return { text: 'text-red-600', label } as const
  return { text: 'text-amber-600', label: label || 'creating' } as const
})

const inputNeeded = computed(() => props.state.inputNeeded ?? [])
const customizations = computed(() => props.state.customizations ?? [])

/** Why creation failed, labeled with its provenance (`harness` — tunneled). */
const creationError = computed(() =>
  props.state.creationError ? describeErrorInfo(props.state.creationError) : null,
)

/** Label a chat URI for the input-needed rows ("Main", "Side · …"). */
function chatName(uri: string): string {
  const chat = props.state.chats.find((c) => c.resource === uri)
  return chat ? chatLabel(chat, props.state.defaultChat, props.summary.title) : uri
}
</script>

<template>
  <div class="p-4">
    <fwb-alert v-if="creationError" type="danger" border class="px-3 py-2 text-xs">
      <template #title>
        <p class="font-medium">Creation failed</p>
      </template>
      <p class="mt-1"><ErrorNote :error="creationError" /></p>
    </fwb-alert>

    <div class="mt-3 flex items-center gap-2 text-xs">
      <span class="font-medium text-slate-700">{{ summary.provider }}</span>
      <span v-if="String(state.lifecycle) !== 'ready'" :class="lifecycleBadge.text">
        {{ lifecycleBadge.label }}
      </span>
    </div>

    <dl class="mt-4 space-y-2.5 text-xs">
      <div>
        <dt class="text-[10px] uppercase tracking-wide text-slate-400">Session ID</dt>
        <dd class="mt-0.5">
          <code class="select-all break-all rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700"
            >{{ summary.resource }}</code
          >
        </dd>
      </div>
      <div>
        <dt class="text-[10px] uppercase tracking-wide text-slate-400">Created</dt>
        <dd class="text-slate-700">{{ formatTimestamp(summary.createdAt) }}</dd>
      </div>
      <div>
        <dt class="text-[10px] uppercase tracking-wide text-slate-400">Modified</dt>
        <dd class="text-slate-700">
          {{ formatTimestamp(summary.modifiedAt) }}
          <span class="text-slate-400">({{ formatRelativeTime(summary.modifiedAt) }})</span>
        </dd>
      </div>
      <div v-if="state.workingDirectories?.length">
        <dt class="text-[10px] uppercase tracking-wide text-slate-400">Working directories</dt>
        <dd class="mt-1 flex flex-wrap gap-1">
          <code
            v-for="dir in state.workingDirectories"
            :key="dir"
            class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700"
            >{{ dir }}</code
          >
        </dd>
      </div>
      <div v-if="state.activeClients.length">
        <dt class="text-[10px] uppercase tracking-wide text-slate-400">Active clients</dt>
        <dd class="mt-0.5 text-slate-700">
          {{ state.activeClients.map((c) => c.displayName ?? c.clientId).join(' · ') }}
        </dd>
      </div>
    </dl>

    <!-- Customizations: plugins/directories and the children they contribute -->
    <div class="mt-5">
      <h4 class="text-xs font-semibold text-slate-900">Customizations</h4>
      <p v-if="!customizations.length" class="mt-1.5 text-xs text-slate-400">
        None published for this session.
      </p>
      <ul v-else class="mt-2 space-y-2">
        <li v-for="top in customizations" :key="top.id">
          <div class="flex items-center gap-2">
            <span class="min-w-0 flex-1 truncate text-xs text-slate-800">{{ top.name }}</span>
            <span class="text-[10px] uppercase tracking-wide text-slate-400">
              {{ customizationTypeLabel(top.type) }}
            </span>
            <fwb-toggle
              size="sm"
              :model-value="customizationEnabled(top)"
              @update:model-value="emit('toggleCustomization', top.id)"
            />
          </div>
          <ul
            v-if="childrenOf(top).length"
            class="mt-1 space-y-1 border-l border-slate-100 pl-3"
          >
            <li v-for="child in childrenOf(top)" :key="child.id" class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-xs text-slate-600">{{ child.name }}</span>
              <span class="text-[10px] uppercase tracking-wide text-slate-400">
                {{ customizationTypeLabel(child.type) }}
              </span>
              <fwb-toggle
                size="sm"
                :model-value="customizationEnabled(child)"
                @update:model-value="emit('toggleCustomization', child.id)"
              />
            </li>
          </ul>
        </li>
      </ul>
    </div>

    <!-- inputNeeded roll-up: why this session is blocked -->
    <div class="mt-5">
      <h4 class="text-xs font-semibold text-slate-900">
        Needs input
        <span v-if="inputNeeded.length" class="font-normal text-slate-400">({{ inputNeeded.length }})</span>
      </h4>
      <ul v-if="inputNeeded.length" class="mt-2 space-y-1.5">
        <li
          v-for="request in inputNeeded"
          :key="request.id"
          class="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
        >
          <div class="flex flex-wrap items-baseline gap-1.5">
            <span class="text-[10px] font-medium uppercase tracking-wide text-amber-600">
              {{ inputRequestKindLabel(request.kind) }}
            </span>
            <span class="text-xs text-slate-800">{{ inputRequestSummary(request) }}</span>
          </div>
          <p class="mt-0.5 truncate text-[10px] text-slate-400">
            {{ chatName(request.chat) }} · id {{ request.id }}
          </p>
        </li>
      </ul>
      <p v-else class="mt-1.5 text-xs text-slate-400">Nothing is blocking this session.</p>
    </div>
  </div>
</template>
