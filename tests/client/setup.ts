import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'

// Vitest globals are off, so Testing Library's automatic cleanup is not registered.
afterEach(cleanup)

// The manifest opens on CONTRACTS; the older manifest tests were written for the DROP-OFFS layout.
// manifestViews.test.tsx clears this to see the default.
beforeEach(() => localStorage.setItem('bca.manifestView', 'dropoffs'))
