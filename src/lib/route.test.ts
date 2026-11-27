import { describe, expect, it } from 'vitest'
import { parseRoute, routeHref } from './route'

const ID = '0b0e7f3e-2c35-4d1b-9a4e-6a1d3f1c2b10'

describe('hash routes', () => {
  it('reads a page, a record and a tab', () => {
    expect(parseRoute('#/accounts')).toEqual({ page: 'accounts' })
    expect(parseRoute(`#/accounts/${ID}`)).toEqual({ page: 'accounts', id: ID })
    expect(parseRoute('#/admin/audit')).toEqual({ page: 'admin', tab: 'audit' })
  })

  it('falls back to Overview for anything unknown', () => {
    expect(parseRoute('')).toEqual({ page: 'overview' })
    expect(parseRoute('#/payroll')).toEqual({ page: 'overview' })
    expect(parseRoute('#/accounts/<script>')).toEqual({ page: 'accounts' })
  })

  it('writes what it reads', () => {
    const r = { page: 'accounts' as const, id: ID }
    expect(parseRoute(routeHref(r))).toEqual(r)
  })
})
