/**
 * Keeps the demo out of the normal build. The demo data holds this marker (src/demo/data.ts,
 * checked by tests/demo.test.ts) and the demo notice holds the sentence. The normal build must
 * hold neither, and the demo build must hold both.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const DEMO_MARKER = 'laxus-demo-data-v1'
export const DEMO_NOTICE = 'Demo with synthetic data. Nothing is saved. Read only.'

export function checkDemoBoundary(dir: string, demo: boolean): string[] {
  const text = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(?:js|html)$/.test(e.name))
    .map((e) => readFileSync(path.join(e.parentPath, e.name), 'utf8'))
    .join('\n')
  const found = [DEMO_MARKER, DEMO_NOTICE].filter((s) => text.includes(s))
  if (demo) return found.length === 2 ? [] : ['The demo build is missing the demo code.']
  return found.map((s) => `The normal build contains demo text: "${s}".`)
}
