import { lazy, Suspense, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase/client'
import { FoundationPage } from '../features/foundation/FoundationPage'
import {
  appearanceKey, applyAppearance, defaultAppearance, readAppearance,
  type Appearance,
} from './appearance'

const Studio = lazy(() => import('../features/studio/Studio').then(({ Studio }) => ({ default: Studio })))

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

  if (supabase) return <Suspense fallback={<p className="p-6" role="status">Loading studio…</p>}>
    <Studio client={supabase} appearance={appearance} onAppearanceChange={changeAppearance} />
  </Suspense>
  return <FoundationPage appearance={appearance} onAppearanceChange={changeAppearance} />
}
