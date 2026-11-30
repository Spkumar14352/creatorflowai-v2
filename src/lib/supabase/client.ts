import { createClient } from '@supabase/supabase-js'
import { readSupabaseConfig } from './config'

export const supabaseConfig = readSupabaseConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
)

export const supabase = supabaseConfig.status === 'configured'
  ? createClient(supabaseConfig.url, supabaseConfig.publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
  : null
