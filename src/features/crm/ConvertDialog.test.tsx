import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Lead } from '@/features/crm/api'
import { ConvertDialog } from '@/features/crm/LeadDialog'
import { useSaveStore } from '@/store/useSaveStore'
import { fakeApi } from '@/test/fakeApi'

// Invented names only.
const lead = { id: '30000000-0000-4000-8000-000000000001', fullName: 'Lena Lead', companyName: 'Lena Ltd', version: 4, owner: { id: 'u1', name: 'Rep One' } } as unknown as Lead
const STAGE = '20000000-0000-4000-8000-000000000001'
afterEach(() => vi.unstubAllGlobals())

const routes = (convert: () => { status?: number; json: unknown }) => ({
  'GET /stages': () => ({ json: { stages: [{ id: STAGE, name: 'Sales Lead', kind: 'open', position: 1 }] } }),
  'GET /accounts': () => ({ json: { accounts: [{ id: 'a1', name: 'Alder Works', canEdit: true }], total: 1 } }),
  'GET /regions': () => ({ json: { territories: [{ id: 'TL2', name: 'Visayas', provisional: true, regions: [{ id: 'r1', code: 'VII', name: 'Central Visayas', provisional: true }] }] } }),
  'GET /contacts': () => ({ json: { contacts: [{ id: 'c1', fullName: 'Ed Existing' }] } }),
  'POST /leads/:id/convert': convert,
})

describe('ConvertDialog', () => {
  it('sends one request id per attempt, so a retry after a lost reply is answered with the first result', async () => {
    useSaveStore.getState().reset()
    let n = 0
    const { calls } = fakeApi(routes(() => (++n === 1 ? { status: 500, json: { error: 'Server error.' } } : { json: { lead, accountId: 'a9', contactId: null, dealId: 'd9', replayed: true } })))
    const done = vi.fn()
    render(<ConvertDialog lead={lead} onClose={() => {}} onDone={done} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Convert' }))
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('button', { name: 'Convert' }))
    await waitFor(() => expect(done).toHaveBeenCalledWith('a9', 'd9'))
    const sent = calls.filter((c) => c.path === `/leads/${lead.id}/convert`).map((c) => (c.body as { requestId: string }).requestId)
    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(sent[1]).toBe(sent[0])
  })

  it('offers the region for a new account and an existing contact for an existing one', async () => {
    useSaveStore.getState().reset()
    const { calls } = fakeApi(routes(() => ({ json: { lead, accountId: 'a1', contactId: 'c1', dealId: null, replayed: false } })))
    render(<ConvertDialog lead={lead} onClose={() => {}} onDone={() => {}} />)
    await userEvent.selectOptions(await screen.findByLabelText('Region (gives the territory)'), 'r1')
    await userEvent.selectOptions(screen.getByLabelText('Account'), 'existing')
    expect(screen.queryByLabelText('Region (gives the territory)')).not.toBeInTheDocument()
    await userEvent.selectOptions(await screen.findByLabelText('Existing account'), 'a1')
    await userEvent.selectOptions(await screen.findByLabelText('Contact'), 'c1')
    await userEvent.click(screen.getByRole('button', { name: 'Convert' }))
    await waitFor(() => expect(calls.find((c) => c.path === `/leads/${lead.id}/convert`)?.body).toMatchObject({ account: { mode: 'existing', accountId: 'a1' }, createContact: false, contactId: 'c1', regionId: null }))
  })
})
