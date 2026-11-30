import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import '@fontsource/noto-sans-telugu/telugu-400.css'
import '@fontsource/noto-sans-devanagari/devanagari-400.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
)
