<script setup lang="ts">
import { computed, ref } from 'vue'
import { FwbAlert, FwbButton, FwbSelect, FwbSpinner } from 'flowbite-vue'
import SessionRow from './SessionRow.vue'
import { describeError, type DescribedError } from '../ahp/errors'
import { useConnection } from '../composables/useConnection'
import { useRootChannel } from '../composables/useRootChannel'
import ErrorNote from './ErrorNote.vue'

const props = defineProps<{ selectedUri: string | null }>()
const emit = defineEmits<{ select: [uri: string | null] }>()

const connection = useConnection()
const { harnesses } = useRootChannel()
const { sessions, sessionsLoaded, sessionsError, refreshSessions, createSession } = connection

const provider = ref('')
const busy = ref(false)
const actionError = ref<DescribedError | null>(null)

const providerOptions = computed(() =>
  harnesses.value.map((h) => ({ name: h.displayName || h.provider, value: h.provider })),
)

async function onCreate(): Promise<void> {
  busy.value = true
  actionError.value = null
  try {
    const uri = await createSession({ provider: provider.value || undefined })
    emit('select', uri)
  } catch (e) {
    actionError.value = describeError(e)
  } finally {
    busy.value = false
  }
}

function toggle(uri: string): void {
  emit('select', props.selectedUri === uri ? null : uri)
}
</script>

<template>
  <aside class="flex h-full flex-col border-r border-slate-200 bg-white">
    <div class="shrink-0 border-b border-slate-100 p-3">
      <div class="flex items-center gap-2">
        <h2 class="text-sm font-semibold text-slate-900">Sessions</h2>
        <fwb-button size="sm" color="alternative" class="ml-auto" @click="refreshSessions">
          Refresh
        </fwb-button>
      </div>
      <!-- Harness is a creation parameter here (a session is bound to its
           harness for life) — not a filter on the list below. -->
      <div class="mt-3">
        <p class="text-[10px] font-medium uppercase tracking-wide text-slate-400">New session</p>
        <div class="mt-1 flex items-end gap-1.5">
          <fwb-select
            v-model="provider"
            :options="providerOptions"
            placeholder="Default harness"
            size="sm"
            wrapper-class="min-w-0 flex-1"
            aria-label="Harness for the new session"
            clearable
          />
          <fwb-button size="sm" :loading="busy" :disabled="busy" @click="onCreate">
            Create
          </fwb-button>
        </div>
      </div>
      <p v-if="actionError" class="mt-2 text-xs text-red-600">
        <ErrorNote :error="actionError" />
      </p>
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
