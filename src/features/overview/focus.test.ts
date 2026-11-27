import { describe, expect, it } from 'vitest'
import { focusFor, type ActionItem } from './focus'

const action = (id: string, urgent: boolean): ActionItem => ({ id, urgent, title: id, detail: '', count: 1, items: [] })
const failed = [{ key: 'account:1', label: 'Account Bluefin', reason: 'Someone else changed it.', at: 1 }]

describe('the focus banner', () => {
  it('puts a failed save before anything else', () => {
    expect(focusFor(failed, [action('x', true)], null, '').kind).toBe('failed-save')
  })

  it('shows the most urgent action next', () => {
    const f = focusFor([], [action('normal', false), action('urgent', true)], null, '')
    expect(f.kind === 'action' && f.action.id).toBe('urgent')
  })

  it('never says all clear when it could not check', () => {
    expect(focusFor([], null, 'Network down.', '').kind).toBe('unknown')
  })

  it('says all clear only when there is nothing', () => {
    expect(focusFor([], [], null, 'note').kind).toBe('all-clear')
  })
})
