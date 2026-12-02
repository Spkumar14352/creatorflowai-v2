import { describe, expect, it, vi } from 'vitest'
import { createDownloadHandler } from './handler'

const origin = 'http://localhost:5173'
const ids = {
  brandId: '1f6e7a2e-e6a0-4d2f-a440-9354687121c9',
  assetId: '20a4e9ce-1b52-45f1-a748-dec750d83c32',
  versionId: '2cf8abda-2c6b-428d-baf2-5667fc17c0a7',
}
const objectPath = ids.brandId + '/' + ids.assetId + '/' + ids.versionId + '/source.png'
const signedUrl = 'https://example.supabase.co/storage/v1/object/sign/cfa-private-media/file?token=fixture'

function fixture() {
  const authenticate = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
  const findVerifiedPath = vi.fn<() => Promise<string | null>>().mockResolvedValue(objectPath)
  const sign = vi.fn<() => Promise<string | null>>().mockResolvedValue(signedUrl)
  const accessFor = vi.fn(() => ({ authenticate, findVerifiedPath, sign }))
  const handle = createDownloadHandler(new Set([origin]), accessFor)
  const send = (body = ids, headers: Record<string, string> = { Authorization: 'Bearer fixture', Origin: origin, 'Content-Type': 'application/json' }) =>
    handle(new Request('https://example.supabase.co/functions/v1/media-download', {
      method: 'POST', body: JSON.stringify(body), headers,
    }))
  return { authenticate, findVerifiedPath, sign, accessFor, send }
}

describe('media-download authorization handler', () => {
  it('rejects a missing session and a disallowed origin before accessing storage', async () => {
    const { send, accessFor } = fixture()
    expect((await send(ids, { Origin: origin })).status).toBe(401)
    expect((await send(ids, { Origin: 'https://untrusted.example', Authorization: 'Bearer fixture' })).status).toBe(403)
    expect(accessFor).not.toHaveBeenCalled()
  })

  it('rejects invalid identifiers and unverified sessions', async () => {
    const { send, authenticate, findVerifiedPath, sign } = fixture()
    expect((await send({ ...ids, versionId: '../file' })).status).toBe(400)
    authenticate.mockResolvedValue(false)
    expect((await send()).status).toBe(401)
    expect(findVerifiedPath).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })

  it('does not sign a version unavailable to the authenticated lookup', async () => {
    const { send, findVerifiedPath, sign } = fixture()
    findVerifiedPath.mockResolvedValue(null)
    expect((await send()).status).toBe(404)
    expect(sign).not.toHaveBeenCalled()
  })

  it('rejects oversized bodies and storage keys outside the authorized version namespace', async () => {
    const { send, findVerifiedPath, sign } = fixture()
    const oversized={...ids,padding:'a'.repeat(2049)}
    expect((await send(oversized)).status).toBe(400)
    expect((await send(ids,{Authorization:'Bearer fixture','Content-Type':'text/plain'})).status).toBe(400)
    findVerifiedPath.mockResolvedValue(objectPath.replace(ids.versionId,'other'))
    expect((await send()).status).toBe(404)
    expect(sign).not.toHaveBeenCalled()
  })

  it('signs only the resolved object and returns a non-cacheable response', async () => {
    const { send, accessFor, sign, findVerifiedPath } = fixture()
    const body = { ...ids, path: '/different/object' }
    const response = await send(body)
    expect(accessFor).toHaveBeenCalledWith('fixture')
    expect(findVerifiedPath).toHaveBeenCalledWith(ids)
    expect(sign).toHaveBeenCalledWith(objectPath, false)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ url: signedUrl })
  })
  it('passes the explicit preview mode through authorization and signing', async () => {
    const { send, findVerifiedPath, sign } = fixture()
    const body = { ...ids, mode: 'preview' }
    expect((await send(body)).status).toBe(200)
    expect(findVerifiedPath).toHaveBeenCalledWith(body)
    expect(sign).toHaveBeenCalledWith(objectPath, true)
  })

  it('signs verified derivatives only for the explicit mode and exact version', async () => {
    const {send,findVerifiedPath,sign}=fixture()
    const request={...ids,mode:'proxy'}
    const proxy=objectPath.replace('source.png','proxy.mp4')
    findVerifiedPath.mockResolvedValue(proxy.replace(ids.versionId,'other'))
    expect((await send(request)).status).toBe(404)
    findVerifiedPath.mockResolvedValue(proxy)
    expect((await send()).status).toBe(404)
    expect(sign).not.toHaveBeenCalled()
    expect((await send(request)).status).toBe(200)
    expect(sign).toHaveBeenCalledWith(proxy,true)
  })

})
