import type { App } from 'vue'
import './style.css'
import AhpClient from './components/AhpClient.vue'
import AhpClientStored from './components/AhpClientStored.vue'

/**
 * Vue plugin: registers `<ahp-client>` (pure view over a host-owned URL) and
 * `<ahp-client-stored>` (self-managing: persists the URL and renders an edit
 * header, for embeds without an app shell). Both components can also be
 * imported and used directly.
 */
const plugin = {
  install(app: App) {
    app.component('ahp-client', AhpClient)
    app.component('ahp-client-stored', AhpClientStored)
  },
}

export { AhpClient, AhpClientStored, plugin }
export type { ConnectionStatus } from './ahp/connection'
export type { DescribedError } from './ahp/errors'
