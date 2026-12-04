import { createApp, h } from 'vue'
import { AhpClientStored } from 'ahp-client'
import 'ahp-client/style.css'
import '../src/site.css'

createApp({
  render: () => h(AhpClientStored, { storagePrefix: 'ahp-client' }),
}).mount('#app')
