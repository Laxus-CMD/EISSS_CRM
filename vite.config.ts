// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { loadEnv, type Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { checkDemoBoundary } from './scripts/demo.ts'
import { checkBundle } from './scripts/secrets.ts'

/** Fails the build when something private would be published. */
function noSecrets(): Plugin {
  let check = () => {}
  return {
    name: 'no-secrets',
    apply: 'build',
    configResolved({ root, mode, envDir, build }) {
      const env = { ...loadEnv(mode, envDir || root, ''), ...process.env }
      check = () => {
        const problems = checkBundle(path.resolve(root, build.outDir), env)
        if (problems.length) throw new Error(`Build stopped, so nothing private is published:\n- ${problems.join('\n- ')}`)
      }
    },
    closeBundle: {
      order: 'post',
      handler(error) {
        if (!error) check()
      },
    },
  }
}

/** Fails the build when the demo leaks into the normal build, or is missing from the demo build. */
function demoBoundary(demo: boolean): Plugin {
  let dir = ''
  return {
    name: 'demo-boundary',
    apply: 'build',
    configResolved({ root, build }) {
      dir = path.resolve(root, build.outDir)
    },
    closeBundle: {
      order: 'post',
      handler(error) {
        if (error) return
        const problems = checkDemoBoundary(dir, demo)
        if (problems.length) throw new Error(`Build stopped:\n- ${problems.join('\n- ')}`)
      },
    },
  }
}

// `npm run build:demo` runs this with --mode demo: a static site for GitHub Pages under the repository path (DEMO_BASE, set by the Pages workflow)..
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), noSecrets(), demoBoundary(mode === 'demo')],
  base: mode === 'demo' ? (process.env.DEMO_BASE ?? '/') : '/',
  define: mode === 'demo' ? { 'import.meta.env.VITE_DEMO': JSON.stringify('true') } : {},
  // Source maps would publish the original code.
  build: { sourcemap: false, outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  // `npm run dev:api` serves the API on 8787. Proxying keeps it same-origin, so the session cookie is first-party.
  server: {
    proxy: { '/api': { target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:8787' } },
  },
  preview: {
    proxy: { '/api': { target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:8787' } },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    css: false,
    // Starting the embedded Postgres can be slow on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 60_000,
    // Every server test file migrates its own database. Too many workers at once starve each other
    // and a slow start looks like a hang, so the pool is capped.
    maxWorkers: 8,
  },
}))
