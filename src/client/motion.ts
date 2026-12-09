/** the owner's OS asks for less motion: animations land at once (the map's flights, the instruments' easing) */
export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
