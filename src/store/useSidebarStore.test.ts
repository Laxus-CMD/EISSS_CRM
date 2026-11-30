import { beforeEach, describe, expect, it } from 'vitest'
import { SIDEBAR_STORAGE_KEY, useSidebarStore } from '@/store/useSidebarStore'

beforeEach(() => {
  localStorage.clear()
  useSidebarStore.setState({ collapsed: false })
})

describe('sidebar store', () => {
  it('starts expanded', () => {
    expect(useSidebarStore.getState().collapsed).toBe(false)
  })

  it('toggles and saves the choice', () => {
    useSidebarStore.getState().toggle()
    expect(useSidebarStore.getState().collapsed).toBe(true)
    expect(JSON.parse(localStorage.getItem(SIDEBAR_STORAGE_KEY) ?? '{}').state).toEqual({ collapsed: true })
  })
})
