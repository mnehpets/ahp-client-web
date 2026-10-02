<script setup lang="ts">
import { computed } from 'vue'
import type { SessionStatus } from '@microsoft/agent-host-protocol'
import { sessionStatusFlags } from '../ahp/session'

/**
 * The only attention signal a row needs: one dot on the far right.
 * Amber = needs my input, red = error, green = new content since I last read.
 * Nothing shows for read/idle — absence is the "all clear" state.
 */
const props = defineProps<{ status: SessionStatus }>()

const attention = computed(() => {
  const flags = sessionStatusFlags(props.status)
  if (flags.error) return { dot: 'bg-red-500', label: 'Error' }
  if (flags.inputNeeded) return { dot: 'bg-amber-500', label: 'Needs input' }
  if (!flags.isRead) return { dot: 'bg-emerald-500', label: 'New content' }
  return null
})
</script>

<template>
  <span
    v-if="attention"
    class="h-2 w-2 shrink-0 rounded-full"
    :class="attention.dot"
    :title="attention.label"
    :aria-label="attention.label"
  />
</template>
