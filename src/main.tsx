import React from 'react'
import ReactDOM from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import Prototype from './App'
import { initStore } from './app/store'
import { initTheme } from './app/theme'
import { notifyWebReady } from './app/widgets'
import './index.css'

/* Service Worker 只在 Web 生产构建里注册：
   原生壳由系统管理离线，调试时注册会挡住热更新。 */
function registerServiceWorker() {
  if (!import.meta.env.PROD) return
  if (Capacitor.isNativePlatform()) return
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined)
  })
}

const params = new URLSearchParams(window.location.search)
const proto = params.has('proto')
const onboardStep = params.get('onboardStep')

async function boot() {
  initTheme()
  registerServiceWorker()
  await initStore()
  const root = ReactDOM.createRoot(document.getElementById('root')!)
  if (onboardStep != null) {
    if (params.has('still')) {
      const s = document.createElement('style')
      s.textContent = '*{animation:none!important;transition:none!important}'
      document.head.appendChild(s)
    }
    const { default: Onboarding } = await import('./app/Onboarding')
    root.render(<Onboarding initialStep={Number(onboardStep)} onDone={() => {}} />)
    return
  }
  const { default: RealApp } = await import('./app/RealApp')
  root.render(<React.StrictMode>{proto ? <Prototype /> : <RealApp />}</React.StrictMode>)
  requestAnimationFrame(() => requestAnimationFrame(notifyWebReady))
}

void boot()
