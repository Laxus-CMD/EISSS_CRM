// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkDemoBoundary, DEMO_MARKER, DEMO_NOTICE } from '../scripts/demo.ts'

describe('keeping the demo out of the normal build', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'demo-'))
  })
  afterEach(() => rmSync(dir, { recursive: true }))

  it('keeps the marker and the notice in step with the source', () => {
    expect(readFileSync('src/demo/data.ts', 'utf8')).toContain(`'${DEMO_MARKER}'`)
    expect(readFileSync('src/demo/DemoShell.tsx', 'utf8')).toContain(DEMO_NOTICE)
  })

  it('passes a normal build without the demo', () => {
    writeFileSync(path.join(dir, 'index.js'), 'console.log("app")')
    expect(checkDemoBoundary(dir, false)).toEqual([])
  })

  it('refuses a normal build that holds demo text', () => {
    writeFileSync(path.join(dir, 'index.js'), `x="${DEMO_MARKER}"`)
    expect(checkDemoBoundary(dir, false)).toHaveLength(1)
    writeFileSync(path.join(dir, 'other.js'), `x="${DEMO_NOTICE}"`)
    expect(checkDemoBoundary(dir, false)).toHaveLength(2)
  })

  it('refuses a demo build without the demo', () => {
    writeFileSync(path.join(dir, 'index.js'), 'console.log("app")')
    expect(checkDemoBoundary(dir, true)).toHaveLength(1)
    writeFileSync(path.join(dir, 'demo.js'), `x="${DEMO_MARKER}${DEMO_NOTICE}"`)
    expect(checkDemoBoundary(dir, true)).toEqual([])
  })
})
