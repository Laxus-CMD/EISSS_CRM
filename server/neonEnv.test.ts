// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkNeonEnv, sameDatabase } from './neonEnv.ts'

const POOLED = 'postgresql://app_user@ep-aaa-bbb-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'
const DIRECT = 'postgresql://neondb_owner@ep-aaa-bbb.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'
const good = { DATABASE_URL: POOLED, DATABASE_URL_UNPOOLED: DIRECT, NEON_BRANCH: 'dev' }

describe('sameDatabase', () => {
  it('treats the pooled and direct address of one endpoint as the same database', () => {
    expect(sameDatabase(POOLED, DIRECT)).toBe(true)
  })
  it('tells apart other endpoints (branches) and other database names', () => {
    expect(sameDatabase(DIRECT, DIRECT.replace('ep-aaa-bbb', 'ep-ccc-ddd'))).toBe(false)
    expect(sameDatabase(DIRECT, DIRECT.replace('.tech/neondb', '.tech/other'))).toBe(false)
  })
  it('is false for missing or non-postgres values', () => {
    expect(sameDatabase(undefined, DIRECT)).toBe(false)
    expect(sameDatabase('.data/pglite', '.data/pglite')).toBe(false)
  })
})

describe('checkNeonEnv', () => {
  it('passes a matching pair and names the target without any credentials', () => {
    const r = checkNeonEnv(good, good)
    expect(r.problems).toEqual([])
    expect(r.target).toBe('ep-aaa-bbb.c-5.ap-southeast-1.aws.neon.tech/neondb (branch dev)')
    expect(JSON.stringify(r)).not.toMatch(/@|neondb_owner|app_user/)
  })
  it('fails clearly when either URL is missing', () => {
    expect(checkNeonEnv({ DATABASE_URL_UNPOOLED: DIRECT }, {}).problems.join()).toMatch(/DATABASE_URL .*not set/)
    expect(checkNeonEnv({ DATABASE_URL: POOLED }, {}).problems.join()).toMatch(/DATABASE_URL_UNPOOLED .*not set/)
  })
  it('fails when the two addresses are swapped or point at different databases', () => {
    expect(checkNeonEnv({ DATABASE_URL: DIRECT, DATABASE_URL_UNPOOLED: POOLED }, {}).problems.length).toBeGreaterThan(0)
    expect(checkNeonEnv({ ...good, DATABASE_URL: POOLED.replace('ep-aaa-bbb', 'ep-x-y') }, {}).problems.join()).toMatch(/different databases/)
  })
  it('fails when the shell or another file overrides what .env.local says', () => {
    const r = checkNeonEnv({ ...good, DATABASE_URL: POOLED.replace('ep-aaa-bbb', 'ep-x-y') }, good)
    expect(r.problems.join()).toMatch(/differs from \.env\.local/)
  })
  it('refuses a TEST_DATABASE_URL that is the Neon database, pooled or direct', () => {
    expect(checkNeonEnv({ ...good, TEST_DATABASE_URL: DIRECT }, good).problems.join()).toMatch(/drop its public schema/)
    expect(checkNeonEnv({ ...good, TEST_DATABASE_URL: POOLED }, good).problems.join()).toMatch(/drop its public schema/)
  })
  it('accepts a TEST_DATABASE_URL on another branch', () => {
    const test = DIRECT.replace('ep-aaa-bbb', 'ep-test-123')
    expect(checkNeonEnv({ ...good, TEST_DATABASE_URL: test }, good).problems).toEqual([])
  })
  it('warns, but does not fail, when the API uses the migration role', () => {
    const r = checkNeonEnv({ ...good, DATABASE_URL: POOLED.replace('app_user', 'neondb_owner') }, {})
    expect(r.problems).toEqual([])
    expect(r.warnings.join()).toMatch(/restricted runtime role/)
  })
})
