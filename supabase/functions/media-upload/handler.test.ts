import { describe, expect, it, vi } from 'vitest'
import { createUploadHandler, uploadLimit, type MediaUpload } from './handler'

const origin = 'http://localhost:5173'
const brandId = '1f6e7a2e-e6a0-4d2f-a440-9354687121c9'
const versionId = '2cf8abda-2c6b-428d-baf2-5667fc17c0a7'
const actorId = '20a4e9ce-1b52-45f1-a748-dec750d83c32'
const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82)

function fixture() {
  const authenticate = vi.fn().mockResolvedValue(actorId)
  const persist = vi.fn<(actor: string, upload: MediaUpload) => Promise<{ assetId: string; versionId: string }>>()
    .mockResolvedValue({ assetId: versionId, versionId })
  const handle = createUploadHandler(new Set([origin]), () => ({ authenticate, persist }))
  const send = (file: File, headers: Record<string, string> = { Authorization: 'Bearer fixture', Origin: origin }) => {
    const body = new FormData()
    body.set('brandId', brandId)
    body.set('versionId', versionId)
    body.set('file', file)
    return handle(new Request('https://example.supabase.co/functions/v1/media-upload', {
      method: 'POST', body, headers,
    }))
  }
  return { authenticate, persist, send }
}

describe('media upload request validation', () => {
  it('requires a verified session before reading and persisting files', async () => {
    const { authenticate, persist, send } = fixture()
    authenticate.mockResolvedValue(null)
    expect((await send(new File([png], 'image.png'))).status).toBe(401)
    expect(persist).not.toHaveBeenCalled()
  })

  it('rejects unsupported bytes even if the client claims a supported content type', async () => {
    const { persist, send } = fixture()
    const response = await send(new File(['a client-supplied executable script'], 'image.png', { type: 'image/png' }))
    expect(response.status).toBe(415)
    expect(persist).not.toHaveBeenCalled()
  })

  it('rejects streamed payloads over the configured cap', async () => {
    const { persist, send } = fixture()
    expect((await send(new File([new Uint8Array(uploadLimit + 16 * 1024)], 'large.png'))).status).toBe(413)
    expect(persist).not.toHaveBeenCalled()
  })

  it('derives the type and checksum from the bytes and uses the authenticated identity', async () => {
    const { persist, send } = fixture()
    const response = await send(new File([png], 'image.png', { type: 'text/plain' }))
    expect(response.status).toBe(201)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(persist).toHaveBeenCalledWith(actorId, {
      brandId, assetId: null, versionId, name: 'image.png', mime: 'image/png', bytes: png,
      checksum: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })
})
