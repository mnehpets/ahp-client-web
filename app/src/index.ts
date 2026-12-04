import type { App } from 'vue'
import './style.css'
import AhpClient from './components/AhpClient.vue'
import AhpClientStored from './components/AhpClientStored.vue'

/**
 * Vue plugin: registers `<ahp-client>` (the host app supplies the URL and
 * saves it when `update:host-url` is emitted) and `<ahp-client-stored>`
 * (saves the URL and client ID itself, for embeds without an app shell).
 * Both components can also be imported and used directly.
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
