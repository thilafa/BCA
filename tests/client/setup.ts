import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'

// Vitest globals are off, so Testing Library's automatic cleanup is not registered.
afterEach(cleanup)

// The manifest opens on CONTRACTS, but the older ManifestScreen/ContractDetail tests were written for
// the DROP-OFFS layout, so every test starts there. This hides the default view from those tests:
// manifestViews.test.tsx clears the key and covers CONTRACTS (incl. the recalculation banner and UNDO).
beforeEach(() => localStorage.setItem('bca.manifestView', 'dropoffs'))
