import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { readJson } from '../_shared/request-body.ts'
import { githubRepository, readPublicRepository } from './metadata.ts'

const endpoint = Deno.env.get('SUPABASE_URL') ?? ''
const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const allowed = new Set((Deno.env.get('CFA_STUDIO_ORIGINS') ?? '').split(',').map((origin) => origin.trim()))

Deno.serve(async (request) => {
  const origin = request.headers.get('Origin')
  const headers = new Headers({ 'Cache-Control':'no-store', Vary:'Origin' })
  const reply = (body: object, status=200) => Response.json(body, { status, headers })
  if (!origin || !allowed.has(origin)) return reply({ error:'Origin unavailable' },403)
  headers.set('Access-Control-Allow-Origin',origin)
  headers.set('Access-Control-Allow-Methods','POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers','authorization, apikey, content-type, x-client-info')
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers})
  if (request.method!=='POST') return reply({error:'Method unavailable'},405)
  if (Deno.env.get('CFA_ENABLE_FACTORY_GITHUB')!=='true') return reply({error:'GitHub research is disabled'},503)
  const token = request.headers.get('Authorization')
  if (!token?.match(/^Bearer \S+$/i)) return reply({error:'Sign in required'},401)
  try {
    const body = await readJson(request, 1024) as { brand?: unknown; url?: unknown } | null
    const repository = githubRepository(body?.url)
    if (!repository || typeof body?.brand !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.brand))
      return reply({error:'A public GitHub repository URL is required'},400)
    const client=createClient(endpoint,anon,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{headers:{Authorization:token}}})
    const { data, error } = await client.rpc('cfa_factory_research_slot',{p_brand:body.brand})
    if (error) return reply({error:'Factory research access unavailable'},403)
    if (data !== true) return reply({error:'Wait before another lookup'},429)
    const metadata = await readPublicRepository(repository)
    return metadata ? reply(metadata) : reply({error:'Public repository metadata unavailable'},502)
  } catch {
    return reply({error:'Repository metadata could not be read'},502)
  }
})
