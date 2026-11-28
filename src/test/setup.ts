// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// The default wait is 1 second. With dozens of test files on many workers, a slow render passes that
// by chance and fails a different test each run. Waiting longer costs nothing when the UI is ready.
configure({ asyncUtilTimeout: 8000 })

afterEach(() => {
  cleanup()
})
