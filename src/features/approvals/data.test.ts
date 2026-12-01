import { afterEach, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { decisionState, timeLabel, verifiedPreview, type Review } from './data'

const content = new TextEncoder().encode('exact fixture bytes')
const checksum = '37d1a7144a9edc14c15bdf7e94857ce97eb72795e7d42c39b1f25a1f9a3228d43'
const review: Review = { id:'review',export_id:'export',created_at:'2026-12-01',assigned_reviewer_id:'user',
  predecessor_id:null,file_checksum:checksum,reviewed_metadata:{},exports:{project_id:'project',export_type:'raw_master_mp4'},
  asset_versions:{id:'version',asset_id:'asset',version_no:2,mime_type:'video/mp4',size_bytes:content.length},
  review_decisions:[] }

afterEach(()=>vi.unstubAllGlobals())

it('uses the latest recorded decision, including revocation',()=>{
  expect(decisionState(review)).toBe('pending')
  expect(decisionState({...review,review_decisions:[
    {id:'a',created_at:'2026-12-01T09:00:00Z',decision:'approved',feedback:null,reviewer_id:'user',review_checks:{}},
    {id:'b',created_at:'2026-12-01T10:00:00Z',decision:'revoked',feedback:'Changed rights',reviewer_id:'user',review_checks:{}},
  ]})).toBe('revoked')
  expect(timeLabel(62000)).toBe('1:02')
})

it('verifies the fetched bytes against the exact saved checksum and fails closed on changed bytes',async()=>{
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',content)),
    (byte)=>byte.toString(16).padStart(2,'0')).join('')
  const signed='https://example.supabase.co/storage/v1/sign/test'
  const functionFetch=vi.fn<typeof fetch>().mockImplementation(async()=>Response.json({url:signed}))
  const client=createClient('https://example.supabase.co','sb_publishable_fixture',{
    global:{fetch:functionFetch},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  })
  vi.stubGlobal('fetch',vi.fn<typeof fetch>().mockImplementation(async()=>new Response(content)))
  const result=await verifiedPreview(client,'brand',{...review,file_checksum:sha},new AbortController().signal)
  expect(await result.text()).toBe('exact fixture bytes')
  expect(functionFetch).toHaveBeenCalledWith('https://example.supabase.co/functions/v1/media-download',expect.objectContaining({
    body:JSON.stringify({brandId:'brand',assetId:'asset',versionId:'version'}),
  }))
  await expect(verifiedPreview(client,'brand',{...review,file_checksum:'0'.repeat(64)},new AbortController().signal))
    .rejects.toThrow('checksum differs')
})
