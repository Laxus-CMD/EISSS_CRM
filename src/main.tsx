import { StrictMode, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from '@/app/App'

async function start() {
  let Root: ComponentType = App
  // The demo build answers the API in the browser. The flag is replaced at build time, so the
  // normal build drops this branch and the demo code with it.
  if (import.meta.env.VITE_DEMO === 'true') {
    const [install, shell] = await Promise.all([import('@/demo/install'), import('@/demo/DemoShell')])
    install.installDemo()
    Root = shell.DemoShell
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  )
}

void start()
