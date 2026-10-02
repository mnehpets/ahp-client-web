/** Reactive view over the `ahp-root://` channel state. */

import { computed } from 'vue'
import { useConnection } from './useConnection'

export function useRootChannel() {
  const connection = useConnection()
  return {
    rootState: connection.rootState,
    /**
     * Harness catalogue from `RootState.agents` — the spec calls each harness
     * an `AgentInfo`; the UI reserves "agent" for per-message custom agents.
     */
    harnesses: computed(() => connection.rootState.value.agents),
    activeSessions: computed(() => connection.rootState.value.activeSessions ?? null),
    config: computed(() => connection.rootState.value.config ?? null),
  }
}
