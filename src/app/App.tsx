import { useEffect, useState } from 'react'
import { FoundationPage } from '../features/foundation/FoundationPage'
import {
  appearanceKey, applyAppearance, defaultAppearance, readAppearance,
  type Appearance,
} from './appearance'

export function App() {
  const [appearance, setAppearance] = useState(() => {
    try {
      return readAppearance(localStorage.getItem(appearanceKey))
    } catch {
      return defaultAppearance
    }
  })

  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => applyAppearance(appearance, preference.matches)
    apply()
    preference.addEventListener('change', apply)
    return () => preference.removeEventListener('change', apply)
  }, [appearance])

  function changeAppearance(value: Appearance) {
    setAppearance(value)
    try {
      localStorage.setItem(appearanceKey, value)
    } catch {
      // The selection still works for this session when storage is unavailable.
    }
  }

  return <FoundationPage appearance={appearance} onAppearanceChange={changeAppearance} />
}
