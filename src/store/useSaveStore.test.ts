import { beforeEach, describe, expect, it } from 'vitest'
import { saveStatus, useSaveStore } from './useSaveStore'

describe('save status', () => {
  beforeEach(() => useSaveStore.getState().reset())

  it('goes saving, then saved', async () => {
    let finish!: () => void
    const p = useSaveStore.getState().track('a', 'Account', () => new Promise<void>((r) => (finish = r)))
    expect(saveStatus(useSaveStore.getState())).toBe('saving')
    finish()
    await p
    expect(saveStatus(useSaveStore.getState())).toBe('saved')
  })

  it('keeps a failure until the same record saves', async () => {
    const { track } = useSaveStore.getState()
    await expect(track('a', 'Account', () => Promise.reject(new Error('Conflict')))).rejects.toThrow('Conflict')
    await track('b', 'Other', async () => {})
    expect(saveStatus(useSaveStore.getState())).toBe('not-saved')
    await track('a', 'Account', async () => {})
    expect(saveStatus(useSaveStore.getState())).toBe('saved')
  })
})
