import { appearances, readAppearance, type Appearance } from '../../app/appearance'
import { supabase, supabaseConfig } from '../../lib/supabase/client'

const supabaseMessage = {
  missing: 'Add the new project URL and publishable key to .env.local, then restart Vite.',
  invalid: 'Check the HTTPS project URL and the sb_publishable_ key in .env.local.',
  configured: 'The browser client is initialized. A live connection has yet to be verified.',
}

export function FoundationPage({ appearance, onAppearanceChange }: {
  appearance: Appearance
  onAppearanceChange: (value: Appearance) => void
}) {
  const status = supabaseConfig.status
  return (
    <>
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-control bg-brand font-heading font-extrabold text-white">CF</span>
            <div>
              <p className="font-heading text-base font-extrabold tracking-tight">CreatorFlowAI V2</p>
              <p className="text-xs text-muted">by ProdXStore</p>
            </div>
          </div>
          <label className="flex items-center gap-3 text-sm font-medium">
            Appearance
            <select className="rounded-control border border-line bg-raised px-3 py-2 capitalize"
              value={appearance} onChange={(event) => onAppearanceChange(readAppearance(event.target.value))}>
              {appearances.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12 sm:py-16">
        <h1 className="font-heading text-4xl font-extrabold tracking-tight sm:text-5xl">From idea to ready-to-publish content</h1>
        <section aria-labelledby="supabase-heading" className="mt-8 max-w-xl rounded-card border border-line bg-panel p-6">
          <h2 id="supabase-heading" className="font-heading text-lg font-bold">Supabase configuration</h2>
          <p className="mt-2 text-sm font-semibold text-accent">{supabase ? 'Configured locally' : status === 'invalid' ? 'Configuration needs attention' : 'Awaiting configuration'}</p>
          <p className="mt-2 break-words text-sm leading-relaxed text-muted">{supabaseMessage[status]}</p>
        </section>
      </main>
    </>
  )
}
