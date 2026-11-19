import { createApp } from 'vue'
import './dev.css'
import AhpClientStored from '../src/components/AhpClientStored.vue'

// Dev page for the self-managing variant: mounted bare, exactly like a
// static-page embed would use it (own storage prefix so it doesn't clash with
// the pure-component harness).
createApp(AhpClientStored, { storagePrefix: 'ahp-client.dev.stored' }).mount('#app')
