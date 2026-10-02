<script setup lang="ts">
import { computed } from 'vue'
import type { DescribedError, ErrorOrigin } from '../ahp/errors'

/**
 * One error line with its provenance: a quiet origin word, quiet meta (state
 * `errorType` or the RPC classification) and the author's message in the
 * surrounding color. Explains where a failure came from without a badge.
 */
const props = defineProps<{ error: DescribedError }>()

/** Explains the label on hover; the label itself stays a single word. */
const originTitle: Record<ErrorOrigin, string> = {
  internal: 'Triggered inside this web client',
  host: 'Observed at the AHP layer — host RPC error, transport failure or rejected dispatch',
  harness: 'Tunneled through AHP state — authored by the harness behind the host',
}

const meta = computed(() => {
  const { errorType, codeName, code } = props.error
  if (errorType) return errorType
  if (code === undefined) return null
  const number = `−${Math.abs(code)}`
  return codeName ? `${codeName} ${number}` : number
})
</script>

<template>
  <span :title="originTitle[error.origin]">
    <span class="text-[10px] font-medium uppercase tracking-wide text-slate-400">{{ error.origin
    }}</span>
    <span v-if="meta" class="font-mono text-[10px] text-slate-400"> · {{ meta }}</span>
    <span class="text-slate-400"> — </span>{{ error.message }}
  </span>
</template>
