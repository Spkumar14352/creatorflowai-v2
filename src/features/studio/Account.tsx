import { useState, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

export function Account({ client }: { client: SupabaseClient }) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up' | 'reset'>('sign-in')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email')).trim()
    const password = String(form.get('password'))
    try {
      if (mode === 'reset') {
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/reset-password' })
        if (error) throw error
        setMessage('If the account exists, a password reset email will arrive shortly.')
      } else {
        const result = mode === 'sign-up'
          ? await client.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } })
          : await client.auth.signInWithPassword({ email, password })
        if (result.error) throw result.error
        if (!result.data.session) setMessage('Check your inbox to confirm your email, then sign in.')
      }
    } catch {
      setError('We could not complete the request. Check your details and try again.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="studio-panel mx-auto max-w-md">
    <h1>{mode === 'sign-up' ? 'Create an account' : mode === 'reset' ? 'Reset your password' : 'Sign in to CreatorFlowAI'}</h1>
    <form onSubmit={submit} className="mt-6 grid gap-4">
      <label>Email<input name="email" type="email" autoComplete="email" required /></label>
      {mode !== 'reset' && <label>Password<input name="password" type="password"
        autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
        minLength={mode === 'sign-up' ? 8 : undefined} required /></label>}
      <button className="studio-primary" disabled={busy}>
        {busy ? 'Working…' : mode === 'sign-up' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}
      </button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
    <div className="mt-5 flex flex-wrap gap-4 text-sm">
      <button className="studio-link" disabled={busy} onClick={() => {
        setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in')
        setMessage('')
        setError('')
      }}>{mode === 'sign-in' ? 'Create an account' : 'Back to sign in'}</button>
      {mode === 'sign-in' && <button className="studio-link" disabled={busy} onClick={() => {
        setMode('reset')
        setMessage('')
        setError('')
      }}>Forgot password?</button>}
    </div>
  </section>
}

export function ResetPassword({ client, onDone }: { client: SupabaseClient; onDone: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const password = String(new FormData(event.currentTarget).get('password'))
    try {
      const { error } = await client.auth.updateUser({ password })
      if (error) throw error
      onDone()
    } catch {
      setError('Could not update your password. Request a fresh link and try again.')
    } finally {
      setBusy(false)
    }
  }
  return <section className="studio-panel mx-auto max-w-md">
    <h1>Choose a new password</h1>
    <form onSubmit={submit} className="mt-6 grid gap-4">
      <label>Password<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
      <button className="studio-primary" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </section>
}

export function Onboarding({ client, onCreated }: { client: SupabaseClient; onCreated: (id: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const { data, error } = await client.rpc('cfa_onboard', {
        p_workspace: String(form.get('workspace')).trim(),
        p_brand: String(form.get('brand')).trim(),
      })
      if (error) throw error
      onCreated(data as string)
    } catch {
      setError('Could not create the workspace. Refresh to check whether it already exists, then retry.')
    } finally {
      setBusy(false)
    }
  }
  return <section className="studio-panel mx-auto max-w-lg">
    <h1>Set up your workspace</h1>
    <p className="mt-2 text-muted">Create the workspace and brand for your first project.</p>
    <form onSubmit={submit} className="mt-6 grid gap-4">
      <label>Workspace name<input name="workspace" maxLength={100} required /></label>
      <label>Brand name<input name="brand" maxLength={100} required /></label>
      <button className="studio-primary" disabled={busy}>{busy ? 'Creating…' : 'Create workspace'}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </section>
}
