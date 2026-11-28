// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const FEATURES = path.join(import.meta.dirname, '..', 'src', 'features')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })
}

/** Every module an app file imports, without comments. */
function specifiers(file: string): string[] {
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1')
  return [...src.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!)
}

const importsOf = (feature: string, target: string) =>
  sources(path.join(FEATURES, feature)).flatMap((f) =>
    specifiers(f)
      .filter((s) => s.startsWith(`@/features/${target}`))
      .map((s) => ({ file: path.relative(FEATURES, f).split(path.sep).join('/'), spec: s })),
  )

describe('screen boundaries', () => {
  it('lets accounting screens embed one operations component and nothing else', () => {
    // UI composition only: the Project row of a document. The server never lets accounting import operations.
    const found = importsOf('accounting', 'operations')
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter((i) => i.spec !== '@/features/operations/DocumentProject')).toEqual([])
  })

  it('lets operations screens use only the documents API module of accounting', () => {
    const found = importsOf('operations', 'accounting')
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter((i) => i.spec !== '@/features/accounting/documentsApi')).toEqual([])
  })

  it('keeps the embedded component free of accounting screens', () => {
    const file = path.join(FEATURES, 'operations', 'DocumentProject.tsx')
    expect(specifiers(file).filter((s) => s.startsWith('@/features/') && s !== '@/features/operations/api')).toEqual([])
  })
})
