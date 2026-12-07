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
// A screen with nothing stored opens HOME, but the older App tests were written for the MANIFEST the app used to
// open on, so every test starts there (the BCA menu's memory, src/client/nav/nav.ts); App.nav.test.tsx clears or sets
// the key itself and covers HOME.
beforeEach(() => {
  localStorage.setItem('bca.manifestView', 'dropoffs')
  localStorage.setItem('bca.earnCollapsed', '0')
  localStorage.removeItem('bca.contractsExpanded')
  localStorage.setItem('bca.nav.v1', JSON.stringify({ current: 'cargo/manifest', hudContext: null, lastCargo: null, lastModule: 'cargo/manifest' }))
})
