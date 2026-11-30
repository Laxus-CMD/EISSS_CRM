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

  it('carries filters after a question mark, and writes them back', () => {
    expect(parseRoute('#/pursuits?terr=TL1&view=table')).toEqual({ page: 'pursuits', query: 'terr=TL1&view=table' })
    expect(parseRoute(`#/pursuits/${ID}?terr=TL2`)).toEqual({ page: 'pursuits', id: ID, query: 'terr=TL2' })
    expect(routeHref({ page: 'pursuits', query: 'terr=TL1' })).toBe('#/pursuits?terr=TL1')
    expect(routeHref({ page: 'pursuits' })).toBe('#/pursuits')
    expect(parseRoute('#/pursuits?')).toEqual({ page: 'pursuits' })
  })

  it('does not let a query reach the page, the record or the tab', () => {
    expect(parseRoute('#/overview?x=/admin')).toEqual({ page: 'overview', query: 'x=/admin' })
  })

  it('writes what it reads', () => {
    const r = { page: 'accounts' as const, id: ID }
    expect(parseRoute(routeHref(r))).toEqual(r)
  })
})
