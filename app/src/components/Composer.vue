<script setup lang="ts">
import { computed } from 'vue'
import { FwbSelect } from 'flowbite-vue'
import type {
  AgentSelection,
  ModelSelection,
  SessionModelInfo,
} from '@microsoft/agent-host-protocol'
import type { AgentOption } from '../ahp/session'
import { folderName, folderPath, isInside, readWorkspaceTrust, sameFolder } from '../ahp/workspace'
import { useConnection } from '../composables/useConnection'
import { useRootChannel } from '../composables/useRootChannel'
import { READONLY, SELECT } from '../lib/controls'
import ErrorNote from './ErrorNote.vue'
import FolderPicker from './FolderPicker.vue'
import SelectionBar from './SelectionBar.vue'

/**
 * The input panel of both a new and an ongoing session: message box, then the
 * options on the left and the parent's buttons (`#actions`) on the right.
 * Harness and folder can only be chosen while the session is new.
 */
const props = defineProps<{
  isNew?: boolean
  disabled?: boolean
  models: SessionModelInfo[]
  agents: AgentOption[]
  /** Ongoing session: what it was created with. */
  harnessName?: string
  workingDirectories?: string[]
}>()
const emit = defineEmits<{ submit: [] }>()

const text = defineModel<string>('text', { required: true })
const modelSelection = defineModel<ModelSelection | null>('modelSelection', { required: true })
const agentSelection = defineModel<AgentSelection | null>('agentSelection', { required: true })
/** New session only. */
const provider = defineModel<string>('provider')
const folder = defineModel<string | null>('folder')

const { setFolderTrust, trustError } = useConnection()
const { rootState, harnesses } = useRootChannel()

const harnessOptions = computed(() =>
  harnesses.value.map((h) => ({ name: h.displayName || h.provider, value: h.provider })),
)

/** `null` when the host has no trust setting; the control is then hidden. */
const trust = computed(() => readWorkspaceTrust(rootState.value))
const trusted = computed(
  () => !!folder.value && !!trust.value?.trustedUris.some((t) => sameFolder(t, folder.value!)),
)
/** A trusted folder above the chosen one, which already covers it. */
const trustedParent = computed(() =>
  folder.value ? trust.value?.trustedUris.find((t) => isInside(folder.value!, t)) : undefined,
)

function onTrust(event: Event): void {
  if (folder.value) setFolderTrust(folder.value, (event.target as HTMLInputElement).checked)
}

function onKeydown(event: KeyboardEvent): void {
  // Enter sends; Shift+Enter inserts a newline.
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (!props.disabled) emit('submit')
  }
}
</script>

<template>
  <div class="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
    <div class="mx-auto max-w-3xl">
      <slot name="notice" />
      <p v-if="isNew && trustError" class="mb-2 text-xs text-red-600">
        Could not change trust: <ErrorNote :error="trustError" />
      </p>
      <textarea
        v-model="text"
        rows="3"
        class="w-full resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-400 focus:outline-none"
        :disabled="disabled"
        placeholder="Message the agent… (Enter to send · Shift+Enter for a newline)"
        @keydown="onKeydown"
      />

      <div class="mt-2 flex items-start gap-3">
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <template v-if="isNew">
            <fwb-select
              :model-value="provider ?? ''"
              :options="harnessOptions"
              placeholder="Harness"
              size="sm"
              wrapper-class="w-36"
              :class="SELECT"
              chevron-class="!right-2"
              :disabled="disabled"
              aria-label="Harness"
              title="Harness"
              @update:model-value="provider = String($event)"
            />
            <FolderPicker
              :model-value="folder ?? null"
              :disabled="disabled"
              @update:model-value="folder = $event"
            />
            <template v-if="trust && folder">
              <span v-if="!trust.enabled" class="text-xs text-slate-400">All folders trusted</span>
              <span
                v-else-if="trustedParent"
                class="text-xs text-slate-400"
                :title="`Inside the trusted folder ${folderPath(trustedParent)}`"
              >
                Trusted
              </span>
              <label
                v-else
                class="flex h-7 items-center gap-1 text-xs text-slate-700"
                title="Trust this folder: lets the agent load the project's instructions and settings. Trust only folders whose contents you trust."
              >
                <input type="checkbox" :checked="trusted" :disabled="disabled" @change="onTrust" />
                Trust
              </label>
            </template>
          </template>
          <template v-else>
            <span v-if="harnessName" :class="READONLY" title="Harness (fixed for this session)">
              {{ harnessName }}
            </span>
            <span
              v-if="workingDirectories?.length"
              :class="READONLY"
              :title="workingDirectories.map(folderPath).join('\n')"
            >
              <span class="icon-[mdi--folder-outline] block size-3.5" aria-hidden="true"></span>
              <span class="max-w-32 truncate">{{ folderName(workingDirectories[0]) }}</span>
              <span v-if="workingDirectories.length > 1">+{{ workingDirectories.length - 1 }}</span>
            </span>
          </template>

          <SelectionBar
            v-model:model-selection="modelSelection"
            v-model:agent-selection="agentSelection"
            :models="models"
            :agents="agents"
            :disabled="disabled"
          />
        </div>

        <div class="flex shrink-0 items-center gap-2">
          <slot name="actions" />
        </div>
      </div>
    </div>
  </div>
</template>
