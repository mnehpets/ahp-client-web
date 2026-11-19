import { createApp } from 'vue'
import { plugin } from '../src/index'
import './dev.css'
import DevApp from './App.vue'

createApp(DevApp).use(plugin).mount('#app')
