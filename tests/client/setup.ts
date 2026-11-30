import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'

// Vitest globals are off, so Testing Library's automatic cleanup is not registered.
afterEach(cleanup)

// The manifest opens on CONTRACTS, but the older ManifestScreen/ContractDetail tests were written for
// the DROP-OFFS layout, so every test starts there. This hides the default view from those tests:
// manifestViews.test.tsx clears the key and covers CONTRACTS (incl. the recalculation banner and UNDO).
// EARNINGS starts collapsed, but the earnings tests were written for the expanded panel, so every test starts
// expanded; the collapse tests clear or set the key themselves.
// CONTRACTS cards start collapsed: no test inherits another's expanded contracts.
beforeEach(() => {
  localStorage.setItem('bca.manifestView', 'dropoffs')
  localStorage.setItem('bca.earnCollapsed', '0')
  localStorage.removeItem('bca.contractsExpanded')
})
