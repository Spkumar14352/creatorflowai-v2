import tokens from '../../design/design-tokens.json'

export const appearances = ['system', 'light', 'dark'] as const
export type Appearance = typeof appearances[number]
export const appearanceKey = 'creatorflowai-v2.appearance'
export const defaultAppearance: Appearance = 'system'

export function readAppearance(value: string | null): Appearance {
  return appearances.find((appearance) => appearance === value) ?? defaultAppearance
}

export function resolveAppearance(appearance: Appearance, prefersDark: boolean) {
  return appearance === 'system' ? (prefersDark ? 'dark' : 'light') : appearance
}

export function applyAppearance(appearance: Appearance, prefersDark: boolean) {
  const theme = resolveAppearance(appearance, prefersDark)
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  for (const [name, color] of Object.entries(tokens.colors[theme])) {
    root.style.setProperty(`--cfa-${name}`, color)
  }
  for (const [name, radius] of Object.entries(tokens.radiusPx)) {
    root.style.setProperty(`--cfa-radius-${name}`, `${radius}px`)
  }
}
