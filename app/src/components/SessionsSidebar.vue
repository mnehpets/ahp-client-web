<script setup lang="ts">
import { FwbAlert, FwbButton, FwbSpinner } from 'flowbite-vue'
import SessionRow from './SessionRow.vue'
import { useConnection } from '../composables/useConnection'
import ErrorNote from './ErrorNote.vue'

const props = defineProps<{ selectedUri: string | null; creating?: boolean }>()
const emit = defineEmits<{ select: [uri: string | null]; new: [] }>()

const connection = useConnection()
const { sessions, sessionsLoaded, sessionsError, refreshSessions } = connection

function toggle(uri: string): void {
  emit('select', props.selectedUri === uri ? null : uri)
}
</script>

<template>
  <aside class="flex h-full flex-col border-r border-slate-200 bg-white">
    <div class="shrink-0 border-b border-slate-100 p-3">
      <div class="flex items-center gap-2">
        <fwb-button
          size="sm"
          :color="creating ? 'default' : 'alternative'"
          aria-label="New session"
          title="New session"
          :aria-pressed="creating"
          @click="emit('new')"
        >
          <span class="icon-[mdi--plus] block size-4" aria-hidden="true"></span>
        </fwb-button>
        <fwb-button
          size="sm"
          color="alternative"
          aria-label="Refresh sessions"
          title="Refresh sessions"
          @click="refreshSessions"
        >
          <span class="icon-[mdi--refresh] block size-4" aria-hidden="true"></span>
        </fwb-button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <fwb-alert
        v-if="sessionsError"
        type="danger"
        border
        class="mb-2 px-3 py-2 text-xs"
      >
        <ErrorNote :error="sessionsError" />
      </fwb-alert>

      <div
        v-if="!sessionsLoaded && !sessions.length"
        class="flex items-center gap-2 px-2 py-6 text-slate-400"
      >
        <fwb-spinner size="3" />
        <p class="text-xs">Loading sessions…</p>
      </div>
      <p v-else-if="!sessions.length" class="px-3 py-6 text-center text-xs text-slate-400">
        No sessions on this host yet.
      </p>
      <template v-else>
        <SessionRow
          v-for="session in sessions"
          :key="session.resource"
          :session="session"
          :selected="selectedUri === session.resource"
          @select="toggle(session.resource)"
        />
      </template>
    </div>
  </aside>
</template>
