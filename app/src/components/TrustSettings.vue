<script setup lang="ts">
import { computed } from 'vue'
import { folderPath, readWorkspaceTrust } from '../ahp/workspace'
import { useRootChannel } from '../composables/useRootChannel'

/** Read-only view of the host's workspace trust setting. */
const { rootState } = useRootChannel()
const trust = computed(() => readWorkspaceTrust(rootState.value))
</script>

<template>
  <section>
    <h3 class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
      Workspace trust
    </h3>
    <p v-if="!trust" class="mt-2 text-xs text-slate-400">This host has no trust setting.</p>
    <p v-else-if="!trust.enabled" class="mt-2 text-xs text-slate-600">
      Trust checks are off: the host trusts all folders.
    </p>
    <p v-else-if="!trust.trustedUris.length" class="mt-2 text-xs text-slate-400">
      No trusted folders.
    </p>
    <template v-else>
      <p class="mt-2 text-xs text-slate-500">Trusted folders, including everything inside them:</p>
      <ul class="mt-1 space-y-1">
        <li v-for="uri in trust.trustedUris" :key="uri">
          <code class="break-all rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{{
            folderPath(uri)
          }}</code>
        </li>
      </ul>
    </template>
  </section>
</template>
