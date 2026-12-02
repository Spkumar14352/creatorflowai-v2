import { describe, expect, it, vi } from 'vitest'
import { authorizationUrl, callbackMatches, challenge, createGoogle, googleScopes, nonce, retryDelay,
  stateCookie, uploadEndpoint, vault } from '../../../supabase/functions/_shared/google-publishing'

const app = { clientId: 'test', secret: 'test', callback: 'https://project.example/functions/v1/publishing-oauth/callback' }
const channel = 'UC' + 'a'.repeat(22)
const video = 'a'.repeat(11)
const reference = 'https://www.googleapis.com/resumable/upload/youtube/v3/videos?upload_id=example123'
const credentials = { access: 'test', refresh: 'test', scopes: googleScopes, expiry: '2026-12-01T00:00:00Z' }

describe('Google publishing protocol', () => {
  it('uses PKCE S256 and requires the exact per-request browser cookie', async () => {
    const state = nonce()
    const proof = await challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    expect(proof).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    expect(new URL(authorizationUrl(app, state, proof)).searchParams.get('code_challenge_method')).toBe('S256')
    const cookie = stateCookie(state) + '=' + state
    expect(callbackMatches(state, cookie)).toBe(true)
    expect(callbackMatches(nonce(), cookie)).toBe(false)
    expect(callbackMatches(state, null)).toBe(false)
  })

  it('binds encrypted credentials to their tenant context', async () => {
    const secure = await vault(btoa('12345678901234567890123456789012'))
    const sealed = await secure.seal(credentials, 'brand-one')
    expect(await secure.open(sealed, 'brand-one')).toEqual(credentials)
    await expect(secure.open(sealed, 'brand-two')).rejects.toThrow()
    await expect(secure.open(sealed + 'AA', 'brand-one')).rejects.toThrow()
  })

  it('rejects untrusted upload URLs and honors confirmed byte progress', async () => {
    expect(() => uploadEndpoint(reference.replace('www.googleapis.com', 'example.test'))).toThrow('session_unavailable')
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 308, headers: { Range: 'bytes=0-14' } }))
      .mockResolvedValueOnce(Response.json({ id: video }))
    const google = createGoogle(app, fetcher)
    expect(await google.session(reference, 'test', 20)).toEqual({ offset: 15, id: null })
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { 'Content-Range': 'bytes */20' } })
    expect(await google.session(reference, 'test', 20, new Uint8Array(20), 15)).toEqual({ offset: 20, id: video })
    expect(fetcher.mock.calls[1][1]).toMatchObject({ headers: { 'Content-Range': 'bytes 15-19/20' } })
  })

  it('classifies replay recovery, revocation and quota without trusting payload details', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 410 }))
      .mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }))
    const google = createGoogle(app, fetcher)
    await expect(google.session(reference, 'test', 20)).rejects.toThrow('session_unavailable')
    await expect(google.refresh(credentials)).rejects.toThrow('expired')
    await expect(google.channel('test')).rejects.toThrow('rate_limited')
    expect(retryDelay('120')).toBe(5000)
  })

  it('verifies an eligible channel from Google and refuses ambiguous channel selection', async () => {
    const profile = { id: channel, snippet: { title: 'Staging channel', thumbnails: { default: { url: 'https://untrusted.example/picture' } } } }
    const other = { ...profile, id: 'UC' + 'b'.repeat(22) }
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ items: [profile] }))
      .mockResolvedValueOnce(Response.json({ items: [profile, other] }))
      .mockResolvedValueOnce(Response.json({ items: [profile, other] }))
    const google = createGoogle(app, fetcher)
    expect(await google.channel('test')).toEqual({ id: channel, name: 'Staging channel', profile: null })
    await expect(google.channel('test')).rejects.toThrow('permission_required')
    expect((await google.channel('test', other.id)).id).toBe(other.id)
  })

  it('requires the exact channel and confirmed processing before reporting success', async () => {
    const record = (privacyStatus: string, processingStatus: string) => Response.json({ items: [{
      id: video, snippet: { channelId: channel }, status: { privacyStatus, uploadStatus: 'processed' },
      processingDetails: { processingStatus },
    }] })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(record('private', 'succeeded'))
      .mockResolvedValueOnce(record('public', 'processing')).mockResolvedValueOnce(record('public', 'failed'))
      .mockResolvedValueOnce(record('public', 'succeeded')).mockResolvedValueOnce(record('public', 'succeeded'))
    const google = createGoogle(app, fetcher)
    expect(await google.inspect('test', video, channel, 'public')).toBe('pending')
    expect(await google.inspect('test', video, channel, 'public')).toBe('pending')
    expect(await google.inspect('test', video, channel, 'public')).toBe('failed')
    expect(await google.inspect('test', video, channel, 'public')).toBe('confirmed')
    expect(await google.inspect('test', video, channel.replaceAll('a', 'b'), 'public')).toBe('failed')
  })
})

it('validates acknowledged offsets and sends one aligned chunk to the pinned session',async()=>{
 const fetcher=vi.fn<typeof fetch>()
  .mockResolvedValueOnce(new Response(null,{status:308,headers:{Range:'bytes=0-262143'}}))
  .mockResolvedValueOnce(new Response(null,{status:308,headers:{Range:'bytes=0-100'}}))
 const adapter=createGoogle({clientId:'fixture',secret:'fixture',callback:'https://example.test/callback'},fetcher)
 const url='https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=fixture123'
 const chunk=new Uint8Array(262144)
 await expect(adapter.uploadChunk(url,'fixture',786432,chunk,0)).resolves.toEqual({id:null,offset:262144})
 expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('Content-Range')).toBe('bytes 0-262143/786432')
 await expect(adapter.uploadChunk(url,'fixture',786432,chunk,262144)).rejects.toThrow(/session_unavailable/)
 await expect(adapter.uploadChunk(url,'fixture',786432,new Uint8Array(15),0)).rejects.toThrow(/session_unavailable/)
 expect(fetcher).toHaveBeenCalledTimes(2)
})
