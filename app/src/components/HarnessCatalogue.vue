<script setup lang="ts">
import type { AgentInfo } from '@microsoft/agent-host-protocol'
import HarnessCard from './HarnessCard.vue'

/**
 * The harness catalogue (`RootState.agents`). The spec calls each harness an
 * "agent" (`AgentInfo`); the UI reserves "agent" for per-message custom agents
 * (modes like plan/ask/execute) — see docs/design.md §5.
 */
defineProps<{ harnesses: AgentInfo[]; activeSessions: number | null }>()
</script>

<template>
  <section>
    <div class="flex items-center gap-2">
      <h3 class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
        Harnesses &amp; models
      </h3>
      <span v-if="activeSessions !== null" class="text-[10px] text-slate-400">
        {{ activeSessions }} active
      </span>
    </div>

    <div v-if="harnesses.length" class="mt-2 space-y-2">
      <HarnessCard v-for="harness in harnesses" :key="harness.provider" :harness="harness" />
    </div>
    <p v-else class="mt-2 text-xs text-slate-400">No harnesses advertised by this host.</p>
  </section>
</template>
