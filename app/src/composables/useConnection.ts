/** Connection-level state: status, handshake result, connect/disconnect. */

import { inject, provide, type InjectionKey } from 'vue'
import type { AhpConnectionStore } from '../ahp/connection'

const ahpConnectionKey: InjectionKey<AhpConnectionStore> = Symbol('ahp-connection')

/** Make a store available to a component subtree (call from the app root). */
export function provideConnection(store: AhpConnectionStore): void {
  provide(ahpConnectionKey, store)
}

/** Access the connection store provided by an ancestor component. */
export function useConnection(): AhpConnectionStore {
  const store = inject(ahpConnectionKey)
  if (!store) {
    throw new Error(
      'useConnection() requires a provided store — call provideConnection(store) in an ancestor (e.g. App.vue).',
    )
  }
  return store
}
