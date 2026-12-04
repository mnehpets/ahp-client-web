<script setup lang="ts">
import { computed } from 'vue'
import { maskHostUrl } from '../lib/format'
import type { InitializeResult } from '@microsoft/agent-host-protocol'

const props = defineProps<{
  init: InitializeResult
  hostUrl: string
  clientId: string
  seenServerSeq: number
}>()

const serverLabel = computed(() => {
  const info = props.init.serverInfo
  if (!info) return null
  return info.version ? `${info.name} ${info.version}` : info.name
})

const automationFeatures = computed<string[]>(() => {
  const a = props.init.automations
  if (!a) return []
  const features: string[] = []
  if (a.create) features.push('create')
  if (a.schedules) features.push('schedules')
  if (a.runCancellation) features.push('run cancellation')
  if (a.runHistoryLimit !== undefined) features.push(`history limit ${a.runHistoryLimit}`)
  return features
})

const telemetryChannels = computed(() => Object.keys(props.init.telemetry ?? {}))

const triggerCharacters = computed(() => props.init.completionTriggerCharacters ?? [])

const snapshotResources = computed(() => props.init.snapshots.map((s) => s.resource))
</script>

<template>
  <section>
    <h3 class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
      Connection &amp; capabilities
    </h3>

    <dl class="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-3 text-xs">
      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Protocol</dt>
        <dd class="text-right">
          <span class="font-mono text-[10px] font-medium text-slate-700">{{ init.protocolVersion }}</span>
          <span class="ml-1 text-[10px] text-slate-400">negotiated</span>
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Host software</dt>
        <dd class="text-right font-medium text-slate-800">{{ serverLabel ?? 'unspecified' }}</dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Host URL</dt>
        <dd class="break-all text-right font-mono text-[10px] text-slate-600">{{ maskHostUrl(hostUrl) }}</dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Client ID</dt>
        <dd class="break-all text-right font-mono text-[10px] text-slate-600">{{ clientId }}</dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">serverSeq</dt>
        <dd class="text-right">
          <span class="font-mono text-[10px] text-slate-600">{{ seenServerSeq }}</span>
          <span class="ml-1 text-[10px] text-slate-400">(handshake: {{ init.serverSeq }})</span>
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Completion triggers</dt>
        <dd class="flex flex-wrap justify-end gap-1">
          <template v-if="triggerCharacters.length">
            <span
              v-for="ch in triggerCharacters"
              :key="ch"
              class="font-mono text-[10px] text-slate-600"
            >
              {{ ch }}
            </span>
          </template>
          <span v-else class="text-[10px] text-slate-400">none</span>
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Terminal prefix</dt>
        <dd class="text-right font-mono text-[10px] text-slate-600">
          {{ init.terminalCommandPrefix ?? '—' }}
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Default directory</dt>
        <dd class="break-all text-right font-mono text-[10px] text-slate-600">
          {{ init.defaultDirectory ?? '—' }}
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Automations</dt>
        <dd class="flex flex-wrap justify-end gap-1">
          <template v-if="automationFeatures.length">
            <span
              v-for="f in automationFeatures"
              :key="f"
              class="text-[10px] text-slate-600"
            >
              {{ f }}
            </span>
          </template>
          <span v-else class="text-[10px] text-slate-400">not advertised</span>
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Telemetry</dt>
        <dd class="flex flex-wrap justify-end gap-1">
          <template v-if="telemetryChannels.length">
            <span
              v-for="ch in telemetryChannels"
              :key="ch"
              class="text-[10px] text-slate-600"
            >
              {{ ch }}
            </span>
          </template>
          <span v-else class="text-[10px] text-slate-400">not advertised</span>
        </dd>
      </div>

      <div class="flex items-start justify-between gap-3 py-2">
        <dt class="shrink-0 text-slate-400">Snapshots</dt>
        <dd class="flex flex-wrap justify-end gap-1">
          <span
            v-for="r in snapshotResources"
            :key="r"
            class="font-mono text-[10px] text-slate-600"
          >
            {{ r }}
          </span>
        </dd>
      </div>
    </dl>
  </section>
</template>
