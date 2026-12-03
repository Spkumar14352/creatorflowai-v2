import { Automation } from './Automation'
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { EpisodeProduction } from './EpisodeProduction'
import { getFactory, relatedTopics, sourceKey, type SeriesVersion, type VaultRevision } from './data'

type Section = 'overview' | 'series' | 'vault' | 'topics' | 'pipeline' | 'schedules'
type Props = { client: SupabaseClient; brandId: string; section: Section; refreshProjects: () => void }
type Data = Awaited<ReturnType<typeof getFactory>>

const sections = {
  overview: ['Content Factory', '/content-factory'],
  series: ['Series Manager', '/content-factory/series'],
  vault: ['Virtual Vault', '/virtual-vault'],
  topics: ['Topic Discovery', '/content-factory/topics'],
  pipeline: ['Production Pipeline', '/content-factory/pipeline'],
  schedules: ['Schedule Manager', '/content-factory/schedules'],
}
const te = {
  description: 'Practical AI and developer workflows in conversational Telugu with English technical terminology.',
  audience: 'Telugu-speaking creators and developers',
  categories: 'Hidden AI features, public GitHub repositories, tutorials, open source, budget-friendly AI, shortcuts, agents, practical workflows, comparisons',
  visual: 'Young adult Indian male presenter, black T-shirt, burnt-orange overshirt. Use an approved reference.',
  narration: 'Natural conversational Telugu',
  shortStructure: 'Hook → Problem → Tool or feature → Demonstration → Result → CTA',
  longStructure: 'Hook → Context → Explanation → Demonstration → Limitations → Use cases → Conclusion → CTA',
}

function Field({ name, label, value, type = 'text', required = false }: {
  name: string; label: string; value?: string | number; type?: string; required?: boolean
}) {
  return <label className="grid gap-1">{label}<input className="studio-input" name={name} type={type} defaultValue={value} required={required} /></label>
}

function SeriesOptions({ data }: { data: Data }) {
  return <label className="grid gap-1">Series<select className="studio-input" name="series" required>
    <option value="">Select a series</option>
    {data.series.map((series) => <option key={series.series_id} value={series.series_id}>{series.name}</option>)}
  </select></label>
}

const editorialFields = {
  description: 'Description', niche: 'Niche', audience: 'Target audience', secondaryLanguage: 'Secondary language',
  terminology: 'Technical terminology', categories: 'Content categories', channel: 'Channel reference',
  visual: 'Visual style', narration: 'Narration style', presenter: 'Presenter reference', branding: 'Branding reference',
  shortStructure: 'Short-form structure', longStructure: 'Long-form structure', budget: 'Advisory budget', providers: 'Provider preferences',
}

export function Factory({ client, brandId, section, refreshProjects }: Props) {
  const [data, setData] = useState<Data | null>(null)
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [series, setSeries] = useState<SeriesVersion | null>(null)
  const [vault, setVault] = useState<VaultRevision | null>(null)
  const [template, setTemplate] = useState(false)
  const [query, setQuery] = useState('')
  const [repoUrl, setRepoUrl] = useState('')
  const [repo, setRepo] = useState<{ name: string; url: string; retrievedAt: string; description: string | null; license: string | null; stars: number | null; forks: number | null; language: string | null; updated: string | null; topics: string[] } | null>(null)

  useEffect(() => {
    const abort = new AbortController()
    void getFactory(client, brandId, abort.signal).then((result) => {
      if (!abort.signal.aborted) setData(result)
    }, () => {
      if (!abort.signal.aborted) setError('Content Factory data is unavailable. Verify access and the migration.')
    })
    return () => abort.abort()
  }, [brandId, client, version])

  async function write(name: string, args: Record<string, unknown>, message: string, onSuccess?: () => void) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const { error } = await client.rpc(name, { p_brand: brandId, ...args })
      if (error) {
        setError(error.code === '42501' ? 'Your role or release access does not allow this action.'
          : error.code === '40001' ? 'This record changed. Refresh before saving again.'
            : error.code === '23514' ? 'An existing limit or a field validation rule blocked this change.'
              : 'The change could not be saved. Verify the submitted values.')
        return
      }
      setVersion((current) => current + 1)
      setNotice(message)
      onSuccess?.()
    } catch {
      setError('The server could not be reached. Refresh to check the saved state.')
    } finally {
      setBusy(false)
    }
  }

  async function lookupRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setRepo(null)
    setError('')
    try {
      const { data, error } = await client.functions.invoke('factory-github',{body:{brand:brandId,url:repoUrl}})
      if (error || !data?.name) setError('Public repository metadata is unavailable. Check the URL, access and GitHub research configuration.')
      else { setVault(null); setRepo(data) }
    } catch {
      setError('Public repository metadata could not be reached.')
    } finally { setBusy(false) }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    switch (section) {
      case 'series':
        void write('cfa_factory_save_series', {
          p_id: series?.series_id ?? null, p_expected: series?.revision ?? null,
          p_name: text('name'), p_language: text('language'), p_short: Number(text('short')), p_long: Number(text('long')),
          p_editorial: Object.fromEntries(Object.keys(editorialFields).map((key) => [key, text(key)])),
        }, 'Series version saved.', () => { setSeries(null); setTemplate(false) })
        break
      case 'vault':
        try { if (!text('research')) sourceKey(text('url')) } catch {
          setError('Use an HTTPS source URL without credentials.'); return
        }
        void write('cfa_factory_save_vault', {
          p_id: vault?.vault_id ?? null, p_expected: vault?.revision ?? null, p_title: text('title'),
          p_category: text('category'), p_url: text('url'), p_research: text('research') || null,
          p_evidence: {...Object.fromEntries(['publisher','license','notes','tags','collection'].map((key) => [key,text(key)])), ...(!text('research') && repo && repo.url === text('url') ? { github:repo } : vault && vault.source_url === text('url') && vault.research_source_id === (text('research') || null) && vault.evidence.github ? { github:vault.evidence.github } : {})},
          p_verification: text('verification'),
        }, 'Source revision saved.', () => { setVault(null); setRepo(null) })
        break
      case 'topics':
        void write('cfa_factory_topic', {
          p_series: text('series'), p_title: text('title'), p_format: text('format'), p_rationale: text('rationale'),
          p_vault: text('vault') || null,
        }, 'Topic proposed.')
        break
      case 'schedules':
        void write('cfa_factory_save_schedule', {
          p_series: text('series'), p_format: text('format'), p_days: form.getAll('days').map(Number),
          p_collection: text('collection') || null, p_time: text('time'), p_zone: text('zone'), p_start: text('start'), p_end: text('end') || null,
        }, 'Schedule saved as disabled.')
    }
  }

  const format = <label className="grid gap-1">Format<select className="studio-input" name="format"><option value="short">Short video</option><option value="long">Long video</option></select></label>
  return <section className="grid gap-5">
    <h1>{sections[section][0]}</h1>
    <nav className="flex flex-wrap gap-2" aria-label="Content Factory">
      {Object.entries(sections).map(([key, [label, path]]) => <Link className="studio-secondary" key={key} aria-current={key === section ? 'page' : undefined} to={path}>{label}</Link>)}
    </nav>
    {error && <p role="alert">{error} <button className="studio-secondary" onClick={() => { setError(''); setVersion((current) => current + 1) }}>Refresh</button></p>}
    {notice && <p role="status">{notice}</p>}
    {!data && !error && <p role="status">Loading records…</p>}
    {data && section === 'overview' && <>
      <dl className="grid gap-3 sm:grid-cols-3">
        {Object.entries({
          'Series in view': data.series.length, 'Proposed topics': data.topics.filter((item) => item.state === 'proposed').length,
          'Approved topics': data.topics.filter((item) => item.state === 'approved').length, 'Planned episodes': data.episodes.length,
          'Recorded occurrences': data.occurrences.length, 'Enabled schedules': data.schedules.filter((item) => item.enabled).length,
        }).map(([label, value]) => <div className="studio-panel" key={label}><dt>{label}</dt><dd className="text-2xl">{value}</dd></div>)}
      </dl>
      <p className="text-sm text-muted">Counts reflect the latest records in this view. Production spend is recorded in the existing workspace wallet.</p>
      <nav className="flex flex-wrap gap-3" aria-label="Production tools">
        <Link to="/planner">Content Calendar</Link><Link to="/agents">Agent Manager</Link><Link to="/approvals">Approval Center</Link><Link to="/analytics">Analytics</Link>
      </nav>
    </>}
    {data && section === 'series' && <>
      <ul className="grid gap-2">{data.series.map((item) => <li className="studio-panel" key={item.series_id}>
        <strong>{item.name}</strong> · {item.language} · Revision {item.revision} <button className="studio-secondary" onClick={() => { setTemplate(false); setSeries(item) }}>Edit series</button>
        <details><summary>Revision history</summary>{data.versions.filter((row) => row.series_id === item.series_id).map((row) => <p key={row.revision}>{row.revision} · {row.name} · {row.short_seconds}s / {row.long_seconds}s</p>)}</details>
      </li>)}</ul>
      <button className="studio-secondary justify-self-start" onClick={() => { setSeries(null); setTemplate(true) }}>Use AI Shortcut Telugu template</button>
      <form key={series ? series.series_id + series.revision : String(template)} className="studio-panel grid gap-3" onSubmit={submit}>
        <h2>{series ? 'Edit series' : 'Create series'}</h2>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <Field name="name" label="Series name" value={series?.name ?? (template ? 'AI Shortcut Telugu' : '')} required />
          <label className="grid gap-1">Primary language<select className="studio-input" name="language" defaultValue={series?.language ?? (template ? 'te' : 'en')}>
            <option value="en">English</option><option value="te">Telugu</option><option value="hi">Hindi</option><option value="ta">Tamil</option><option value="other">Other</option>
          </select></label>
          <Field name="short" label="Short target in seconds (6–90)" type="number" value={series?.short_seconds ?? 60} required />
          <Field name="long" label="Long planning target in seconds (91–1200)" type="number" value={series?.long_seconds ?? 300} required />
          {Object.entries(editorialFields).map(([name, label]) => <Field key={name} name={name} label={label}
            value={series?.editorial[name] ?? (template ? te[name as keyof typeof te] : '')} />)}
          <button className="studio-primary">Save series version</button>
          {series && <button type="button" className="studio-secondary" onClick={() => setSeries(null)}>Cancel edit</button>}
        </fieldset>
      </form>
    </>}
    {data && section === 'vault' && <>
      <label className="grid gap-1">Search the Vault<input className="studio-input" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <ul className="grid gap-2">{data.vault.filter((item) => [item.title,item.category,item.evidence.tags,item.evidence.collection].join(' ').toLowerCase().includes(query.toLowerCase())).map((item) => <li className="studio-panel" key={item.vault_id}>
        <strong>{item.title}</strong> · {item.category} · {item.verification.replaceAll('_',' ')} · Revision {item.revision}
        <button className="studio-secondary" onClick={() => { setRepo(null); setVault(item) }}>Edit source</button>
        <details><summary>Source history</summary>{data.revisions.filter((row) => row.vault_id === item.vault_id).map((row) => <p className="break-all" key={row.revision}>{row.revision} · {row.source_url}</p>)}</details>
      </li>)}</ul>
      <form className="studio-panel grid gap-2" onSubmit={(event) => void lookupRepository(event)}>
        <h2>Public GitHub repository research</h2>
        <label className="grid gap-1">GitHub repository URL<input className="studio-input" type="url" required value={repoUrl} onChange={(event) => setRepoUrl(event.target.value)} /></label>
        <button className="studio-secondary justify-self-start" disabled={busy}>Look up repository</button>
        {repo && <p>{repo.name} · {repo.language ?? 'Language unavailable'} · {repo.stars ?? 'Unavailable'} stars · {repo.forks ?? 'Unavailable'} forks · Retrieved {new Date(repo.retrievedAt).toLocaleString()}</p>}
      </form>
      <form key={vault ? vault.vault_id + vault.revision : repo?.retrievedAt ?? 'new'} className="studio-panel grid gap-3" onSubmit={submit}>
        <h2>{vault ? 'Edit source' : 'Save source'}</h2>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <Field name="title" label="Title" value={vault?.title ?? repo?.name} required /><Field name="category" label="Category" value={vault?.category ?? (repo ? "GitHub repository" : undefined)} required />
          <Field name="url" label="HTTPS source URL" type="url" value={vault?.source_url ?? repo?.url} />
          <label className="grid gap-1">Or link a Research Studio source<select className="studio-input" name="research" defaultValue={vault?.research_source_id ?? ''}>
            <option value="">Manual source</option>{data.sources.map((source) => <option key={source.id} value={source.id}>{source.title || source.url}</option>)}
          </select></label>
          {['publisher','license','notes','tags','collection'].map((key) => <Field key={key} name={key} label={key[0].toUpperCase()+key.slice(1)} value={vault?.evidence[key] ?? (key === 'license' ? repo?.license ?? undefined : key === 'notes' ? repo?.description ?? undefined : undefined)} />)}
          <label className="grid gap-1">Editorial verification<select className="studio-input" name="verification" defaultValue={vault?.verification}>
            <option value="unreviewed">Unreviewed</option><option value="editor_verified">Editor verified</option><option value="rejected">Rejected</option>
          </select></label>
          <button className="studio-primary">Save source revision</button>
          {vault && <button type="button" className="studio-secondary" onClick={() => setVault(null)}>Cancel edit</button>}
        </fieldset>
      </form>
    </>}
    {data && section === 'topics' && <>
      <form className="studio-panel grid gap-3" onSubmit={submit}>
        <h2>Propose a topic</h2>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <SeriesOptions data={data} /><Field name="title" label="Topic title" required />{format}
          <Field name="rationale" label="Editorial rationale" />
          <label className="grid gap-1">Vault evidence<select className="studio-input" name="vault"><option value="">No source selected</option>
            {data.vault.map((item) => <option key={item.vault_id} value={item.vault_id}>{item.title}</option>)}
          </select></label>
          <button className="studio-primary">Propose topic</button>
        </fieldset>
      </form>
      <ul className="grid gap-2">{data.topics.map((topic) => {
        const matches = relatedTopics(topic,data.topics,data.revisions)
        return <li className="studio-panel grid gap-2" key={topic.id}>
          <strong>{topic.title}</strong><p>{topic.format} · {topic.state}</p>
          {matches.length > 0 && <p>Related by title or source · {matches.map((match) => match.title).join(', ')}</p>}
          {topic.state === 'proposed' && <div className="flex flex-wrap gap-2">{['approved','rejected'].map((state) => <button key={state} disabled={busy} className="studio-secondary"
            onClick={() => void write('cfa_factory_review',{p_topic:topic.id,p_state:state},'Editorial decision recorded.')}>{state === 'approved' ? 'Approve topic' : 'Reject topic'}</button>)}</div>}
          {topic.state === 'approved' && !data.episodes.some((episode) => episode.topic_id === topic.id) && <form onSubmit={(event) => {
            event.preventDefault()
            const date = new FormData(event.currentTarget).get('date')
            void write('cfa_factory_episode',{p_topic:topic.id,p_date:date || null},'Episode and project saved.',refreshProjects)
          }}><Field name="date" label="Planned production date" type="date" /><button className="studio-primary" disabled={busy}>Create episode project</button></form>}
        </li>
      })}</ul>
    </>}
    {data && section === 'pipeline' && <ul className="grid gap-2">
      {data.episodes.length === 0 && <li>No episode projects yet.</li>}
      {data.episodes.map((episode) => {
        const exports = data.exports.filter((item) => item.project_id === episode.project_id)
        const workflow = data.workflows.find((item) => item.id === episode.workflow_id)
        const blueprints = data.blueprints.filter((item) => item.project_id === episode.project_id)
        return <li className="studio-panel grid gap-2" key={episode.id}>
          <strong>{data.topics.find((item) => item.id === episode.topic_id)?.title ?? 'Episode'}</strong>
          <p>Series revision {episode.series_revision} · {episode.target_seconds} seconds · {episode.planned_date ?? 'Date not scheduled'}</p>
          <p>{exports.some((item) => item.status === 'verified') ? 'Verified export available'
            : exports.some((item) => item.status === 'processing' || item.status === 'queued') ? 'Render queued or processing'
              : exports[0]?.status === 'failed' ? 'Latest export failed'
                : blueprints[0]?.reviewed_at ? 'Latest storyboard reviewed' : blueprints.length ? 'Storyboard draft' : 'Project created'}</p>
          {episode.target_seconds > 90 && <p>Standard rendering supports up to 90 seconds. {episode.target_seconds > 300 ? 'The current extended profile also cannot render this target.' : 'The extended profile requires a separate staging approval and configuration.'}</p>}
          {episode.workflow_id ? <p>Agent workflow · {workflow?.state.replaceAll('_',' ') ?? 'Status unavailable'}</p>
            : <button disabled={busy} className="studio-secondary justify-self-start"
              onClick={() => void write('cfa_factory_workflow',{p_episode:episode.id},'Zero-credit workflow draft saved for review.')}>Prepare agent workflow draft</button>}
          <details><summary>Production outline</summary>
            <ol className="list-decimal ps-5">{(episode.target_seconds <= 90 ? ['Hook','Problem','Tool or feature','Demonstration','Result and limitations','Call to action']
              : ['Hook','Context and prerequisites','Chapter outline','Demonstrations and required visuals','Limitations and alternatives','Conclusion and call to action']).map((step,index) =>
              <li key={step}>{step}{episode.target_seconds <= 90 ? ' · '+(Math.floor(episode.target_seconds/6)+(index < episode.target_seconds%6 ? 1 : 0))+'s' : ''}</li>)}</ol>
          </details>
          <nav className="flex flex-wrap gap-3" aria-label="Episode tools">
            <Link to={'/projects/'+episode.project_id}>Project</Link><Link to={'/projects/'+episode.project_id+'/research'+(episode.research_id ? '?version='+episode.research_id : '')}>Research</Link>
            <Link to={'/projects/'+episode.project_id+'/storyboard'}>Storyboard</Link><Link to={'/projects/'+episode.project_id+'/timeline'}>Timeline</Link>
            <Link to={'/assistant?project='+episode.project_id+(episode.research_id ? '&research='+episode.research_id : '')}>Script Assistant</Link>
            <Link to={'/agents?project='+episode.project_id}>Agents</Link><Link to="/approvals">Approval Center</Link>
          </nav>
          <EpisodeProduction client={client} brand={brandId} episode={episode.id} project={episode.project_id} />
        </li>
      })}
    </ul>}
    {data && section === 'schedules' && <>
      <Automation key={brandId} client={client} brand={brandId} series={data.series} schedules={data.schedules} />
      <p>New schedules start disabled. Planning requires an approved staging workspace and a running worker. A schedule never authorizes generation, spending or publishing.</p>
      <form className="studio-panel grid gap-3" onSubmit={submit}><h2>Configure recurrence</h2>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <SeriesOptions data={data} />{format}<Field name="time" label="Local time" type="time" required />
          <Field name="zone" label="IANA time zone" value="Asia/Kolkata" required />
          <Field name="collection" label="Optional Vault collection for proposed topics" />
          <Field name="start" label="Start date" type="date" required /><Field name="end" label="End date" type="date" />
          <fieldset className="flex flex-wrap gap-2 sm:col-span-2"><legend>Weekdays</legend>
            {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,index) => <label key={day}><input type="checkbox" name="days" value={index+1} /> {day}</label>)}
          </fieldset>
          <button className="studio-primary">Save disabled schedule</button>
        </fieldset>
      </form>
      <ul className="grid gap-2">{data.schedules.map((item) => <li className="studio-panel grid gap-2" key={item.id}>
        <p>{data.series.find((row) => row.series_id === item.series_id)?.name} · {item.format} · {item.local_time} {item.zone} · {item.enabled ? 'Enabled' : 'Disabled'}</p>
        <button className="studio-secondary" disabled={busy} onClick={() => void write('cfa_factory_set_schedule',{p_id:item.id,p_enabled:!item.enabled},item.enabled ? 'Schedule paused.' : 'Schedule enabled for planning.')}>{item.enabled ? 'Pause' : 'Enable planning'}</button>
        {data.occurrences.filter((run) => run.schedule_id === item.id).map((run) => <p key={run.scheduled_at}>Planning occurrence · {new Date(run.scheduled_at).toLocaleString()}{run.topic_id && <> · <Link to="/content-factory/topics">Topic proposed</Link></>}</p>)}
      </li>)}</ul>
    </>}
  </section>
}
