<script setup lang="ts">
import { FwbAlert, FwbButton, FwbInput } from 'flowbite-vue'
import { useConnection } from '../composables/useConnection'
import ErrorNote from './ErrorNote.vue'

const { status, error, hostUrl, clientId, connect } = useConnection()

const steps = [
  {
    n: 1,
    title: 'Negotiate the protocol version',
    detail: 'The client offers every supported AHP version on initialize; the host picks one.',
  },
  {
    n: 2,
    title: 'Subscribe to ahp-root://',
    detail: 'A snapshot arrives with the handshake, then ordered action envelopes keep it current.',
  },
  {
    n: 3,
    title: 'Browse sessions & harnesses',
    detail:
      'Sessions come from root/listSessions, kept live by root/session* notifications; harnesses render from RootState.agents.',
  },
  {
    n: 4,
    title: 'Drive the chat',
    detail:
      'Chat channels carry turns and streamed response parts — send, steer, queue, cancel and resume, with history paged in on demand.',
  },
]
</script>

<template>
  <div class="mx-auto grid max-w-6xl gap-10 px-6 py-12 lg:grid-cols-2 lg:items-center">
    <section>
      <h2 class="mt-2 text-3xl font-bold tracking-tight text-slate-900">
        Drive coding harnesses from the browser
      </h2>
      <p class="mt-4 text-slate-600">
        This client is a thin view over an
        <a
          class="font-medium text-indigo-600 underline-offset-2 hover:underline"
          href="https://microsoft.github.io/agent-host-protocol/"
          target="_blank"
          rel="noreferrer"
          >Agent Host Protocol</a
        >
        host. The host owns all session truth; the client owns presentation only.
      </p>

      <ul class="mt-6 space-y-3">
        <li v-for="step in steps" :key="step.title" class="flex gap-3">
          <span
            class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700"
          >
            {{ step.n }}
          </span>
          <div>
            <p class="font-medium text-slate-900">{{ step.title }}</p>
            <p class="text-sm text-slate-600">{{ step.detail }}</p>
          </div>
        </li>
      </ul>
    </section>

    <section class="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <h3 class="text-lg font-semibold text-slate-900">Connect to a host</h3>
      <p class="mt-1 text-sm text-slate-600">
        Enter the WebSocket URL of any AHP host (<code class="text-xs">pi-ahp</code>,
        <code class="text-xs">ahpd</code>, the VS Code agent host, …).
      </p>

      <form class="mt-6 space-y-5" @submit.prevent="connect">
        <FwbInput
          v-model="hostUrl"
          label="Host URL"
          placeholder="ws://localhost:8765"
          autocomplete="off"
          spellcheck="false"
        />
        <FwbInput
          v-model="clientId"
          label="Client ID"
          placeholder="ahp-web-…"
          autocomplete="off"
          spellcheck="false"
        />

        <p class="text-xs text-slate-500">
          <code class="text-xs">ws://</code> hosts work from localhost; remote hosts need
          <code class="text-xs">wss://</code> when this app is served over HTTPS.
        </p>

        <FwbAlert v-if="error" type="danger" class="text-sm">
          <ErrorNote :error="error" />
        </FwbAlert>

        <FwbButton
          type="submit"
          color="default"
          class="w-full"
          :loading="status === 'connecting'"
          :disabled="status === 'connecting'"
        >
          {{ status === 'connecting' ? 'Connecting…' : 'Connect' }}
        </FwbButton>
      </form>
    </section>
  </div>
</template>
