<script setup lang="ts">
import type { SessionSummary } from '@microsoft/agent-host-protocol'
import { sessionStatusFlags } from '../ahp/session'
import StatusDot from './StatusDot.vue'
import { formatRelativeTime } from '../lib/format'

defineProps<{ session: SessionSummary; selected: boolean }>()
const emit = defineEmits<{ select: [] }>()
</script>

<template>
  <div
    role="button"
    tabindex="0"
    class="cursor-pointer rounded-xl px-3 py-2 transition-colors"
    :class="[
      selected ? 'bg-indigo-50 ring-1 ring-indigo-200' : 'hover:bg-slate-100',
      sessionStatusFlags(session.status).isArchived ? 'opacity-60' : '',
    ]"
    @click="emit('select')"
    @keydown.enter="emit('select')"
  >
    <div class="flex items-center gap-2">
      <div class="min-w-0 flex-1">
        <p
          class="truncate text-sm"
          :class="selected ? 'font-semibold text-indigo-900' : 'font-medium text-slate-800'"
        >
          {{ session.title }}
        </p>
        <p class="mt-0.5 truncate text-xs text-slate-500">
          {{ session.activity ?? session.provider }}
        </p>
        <p
          v-if="
            session.changes &&
            (session.changes.additions !== undefined || session.changes.deletions !== undefined)
          "
          class="mt-0.5 text-[10px] text-slate-400"
        >
          <template v-if="session.changes.additions !== undefined">
            +{{ session.changes.additions }}
          </template>
          <template v-if="session.changes.deletions !== undefined">
            −{{ session.changes.deletions }}
          </template>
        </p>
      </div>
      <div class="flex flex-col items-end gap-1.5">
        <span class="text-[10px] text-slate-400">{{ formatRelativeTime(session.modifiedAt) }}</span>
        <StatusDot :status="session.status" />
      </div>
    </div>
  </div>
</template>
