// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SERVER = path.join(import.meta.dirname, '..')
const rel = (f: string) => path.relative(SERVER, f).split(path.sep).join('/')

function sources(dir: string, includeTests = false): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full, includeTests)
    return /\.tsx?$/.test(name) && (includeTests || !/\.test\.tsx?$/.test(name)) ? [full] : []
  })
}

/** Source without comments, so a word in a comment never counts as code. */
function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1')
}

/** Every module specifier: static imports and exports, side-effect imports, import() and require(). */
function specifiers(file: string): string[] {
  const src = code(file)
  const out: string[] = []
  for (const re of [/\b(?:from|import)\s*['"]([^'"]+)['"]/g, /\b(?:import|require)\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g]) {
    for (const m of src.matchAll(re)) out.push(m[1]!)
  }
  return out
}

const importsOperations = (file: string) => specifiers(file).some((s) => /(^|\/)operations(\/|$)/.test(s))

describe('module direction', () => {
  it('lets only core/overview and app.ts import operations, across the whole accounting and core trees', () => {
    const files = [...sources(path.join(SERVER, 'accounting'), true), ...sources(path.join(SERVER, 'core'), true)]
    expect(files.length).toBeGreaterThan(30)
    const offenders = files.filter(importsOperations).map(rel)
    // Nothing imports it yet. When Overview gains operations counts, core/overview is the one allowed entry.
    expect(offenders.filter((f) => !f.startsWith('core/overview/'))).toEqual([])
  })

  it('keeps accounting and core/accounts out of operations without exception', () => {
    const files = [...sources(path.join(SERVER, 'accounting'), true), ...sources(path.join(SERVER, 'core', 'accounts'), true)]
    expect(files.filter(importsOperations).map(rel)).toEqual([])
  })

  it('only the app mounts operations from outside it', () => {
    const outside = sources(SERVER).filter((f) => !f.startsWith(path.join(SERVER, 'operations')) && importsOperations(f))
    expect(outside.map(rel)).toEqual(['app.ts'])
  })

  it('catches dynamic, require and side-effect imports (the scanner itself)', () => {
    const probe = (text: string) => {
      const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1')
      return [...src.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g), ...src.matchAll(/\b(?:import|require)\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g)].map((m) => m[1])
    }
    expect(probe("import x from '../../operations/items.ts'")).toEqual(['../../operations/items.ts'])
    expect(probe("await import('../operations/index.ts')")).toEqual(['../operations/index.ts'])
    expect(probe("const r = require('../operations/index.ts')")).toEqual(['../operations/index.ts'])
    expect(probe("import '../operations/index.ts'")).toEqual(['../operations/index.ts'])
    expect(probe("export { a } from '../operations/items.ts'")).toEqual(['../operations/items.ts'])
    expect(probe("// import x from '../operations/items.ts'\n/* require('../operations/x') */")).toEqual([])
  })

  it('lets operations import only the documents module of accounting', () => {
    const files = sources(path.join(SERVER, 'operations'))
    const imports = files.flatMap((f) => specifiers(f).filter((s) => /(^|\/)accounting(\/|$)/.test(s)).map((s) => ({ file: rel(f), s })))
    expect(imports.length).toBeGreaterThan(0)
    expect(imports.filter((i) => !/\/accounting\/documents\.ts$/.test(i.s))).toEqual([])
  })

  it('never reads accounting tables from operations code', () => {
    const files = sources(path.join(SERVER, 'operations'))
    expect(files.length).toBeGreaterThan(2)
    const offenders = files.filter((f) => /\b(?:FROM|JOIN)\s+accounting_/i.test(code(f))).map(rel)
    expect(offenders).toEqual([])
  })
})
