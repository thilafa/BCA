/** every view a screen can show; shared so the server can validate views too */
export const VIEW_IDS = ['home', 'cargo/manifest', 'cargo/route', 'cargo/hold', 'hud', 'settings', 'connections'] as const

export type ViewId = (typeof VIEW_IDS)[number]

export function isViewId(v: unknown): v is ViewId {
  return typeof v === 'string' && (VIEW_IDS as readonly string[]).includes(v)
}
