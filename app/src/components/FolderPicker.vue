<script setup lang="ts">
import { computed, ref } from 'vue'
import { FwbButton, FwbInput, FwbModal } from 'flowbite-vue'
import { childFolder, folderName, folderPath, folderUri, parentFolder } from '../ahp/workspace'
import { describeError, type DescribedError } from '../ahp/errors'
import { useConnection } from '../composables/useConnection'
import { BUTTON } from '../lib/controls'
import ErrorNote from './ErrorNote.vue'

/**
 * Picks a folder on the host: type a path, or browse with `resourceList`.
 * `null` leaves the choice to the host.
 */
const props = defineProps<{ modelValue: string | null; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [uri: string | null] }>()

const { initializeResult, listDirectory } = useConnection()

const open = ref(false)
/** The folder being browsed. */
const current = ref('')
const draft = ref('')
const folders = ref<string[]>([])
const loading = ref(false)
const error = ref<DescribedError | null>(null)
let latest = 0

const parent = computed(() => parentFolder(current.value))

async function browse(uri: string): Promise<void> {
  const request = ++latest
  current.value = uri
  draft.value = folderPath(uri)
  folders.value = []
  error.value = null
  loading.value = true
  try {
    const names = await listDirectory(uri)
    if (request === latest) folders.value = names
  } catch (e) {
    if (request === latest) error.value = describeError(e)
  } finally {
    if (request === latest) loading.value = false
  }
}

function show(): void {
  open.value = true
  void browse(props.modelValue ?? initializeResult.value?.defaultDirectory ?? 'file:///')
}

function onGo(): void {
  const uri = folderUri(draft.value)
  if (uri) void browse(uri)
  else error.value = { origin: 'internal', message: 'Enter an absolute path.' }
}

/** Use what is in the path box, so a typed path works even if browsing fails. */
function choose(): void {
  const uri = folderUri(draft.value)
  if (!uri) return onGo()
  emit('update:modelValue', uri)
  open.value = false
}

function clear(): void {
  emit('update:modelValue', null)
  open.value = false
}
</script>

<template>
  <fwb-button
    size="xs"
    color="alternative"
    :class="BUTTON"
    :disabled="disabled"
    :title="modelValue ? folderPath(modelValue) : 'Working directory: chosen by the host'"
    aria-label="Working directory"
    @click="show"
  >
    <template #prefix>
      <span class="icon-[mdi--folder-outline] block size-3.5" aria-hidden="true"></span>
    </template>
    <span class="block max-w-32 truncate">{{ modelValue ? folderName(modelValue) : 'Default folder' }}</span>
  </fwb-button>

  <fwb-modal
    v-if="open"
    size="lg"
    focus-trap
    header-class="border-b border-slate-200 px-5 py-3"
    body-class="px-5 py-4"
    @close="open = false"
  >
    <template #header>
      <h2 class="text-sm font-semibold text-slate-900">Working directory</h2>
    </template>
    <template #body>
      <div class="flex items-center gap-2">
        <fwb-input
          v-model="draft"
          size="sm"
          wrapper-class="min-w-0 flex-1"
          aria-label="Folder path"
          autocomplete="off"
          spellcheck="false"
          @keyup.enter="onGo"
        />
        <fwb-button size="sm" color="alternative" @click="onGo">Go</fwb-button>
      </div>

      <p v-if="error" class="mt-2 text-xs text-red-600"><ErrorNote :error="error" /></p>
      <p v-else-if="loading" class="mt-2 text-xs text-slate-400">Loading…</p>

      <ul class="mt-2 max-h-48 overflow-y-auto text-xs text-slate-700">
        <li v-if="parent">
          <button
            type="button"
            class="w-full rounded px-2 py-1 text-left hover:bg-slate-100"
            aria-label="Parent folder"
            @click="browse(parent)"
          >
            ..
          </button>
        </li>
        <li v-for="name in folders" :key="name">
          <button
            type="button"
            class="w-full rounded px-2 py-1 text-left hover:bg-slate-100"
            @click="browse(childFolder(current, name))"
          >
            {{ name }}/
          </button>
        </li>
      </ul>

      <div class="mt-2 flex justify-end gap-2">
        <fwb-button v-if="modelValue" size="sm" color="alternative" @click="clear">
          Let the host choose
        </fwb-button>
        <fwb-button size="sm" @click="choose">Use this folder</fwb-button>
      </div>
    </template>
  </fwb-modal>
</template>
