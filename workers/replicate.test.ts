import { expect, it, vi } from 'vitest'
import { createReplicate, outputUrl } from './replicate'

it('submits reviewed input to the authenticated pinned-version endpoint', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'testprediction123', status: 'starting' }))
  const adapter = createReplicate('fixture', fetcher)
  await expect(adapter.submit('a'.repeat(64), 'Reviewed prompt', 5)).resolves.toMatchObject({ status: 'starting' })
  expect(fetcher).toHaveBeenCalledWith('https://api.replicate.com/v1/predictions', expect.objectContaining({
    body: JSON.stringify({ version: 'a'.repeat(64), input: { prompt: 'Reviewed prompt', duration: 5 } }),
    redirect: 'error',
  }))
})

it('rejects unexpected artifact URLs and permits the fixed provider CDN', () => {
  expect(() => outputUrl('https://replicate.delivery.attacker.example/video.mp4')).toThrow()
  expect(() => outputUrl('http://replicate.delivery/video.mp4')).toThrow()
  expect(() => outputUrl(['https://replicate.delivery/a', 'https://replicate.delivery/b'])).toThrow()
  expect(outputUrl(['https://pbxt.replicate.delivery/a/video.mp4']).hostname).toBe('pbxt.replicate.delivery')
})

it('routes image and narration inputs through the same pinned-version API', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer fixture' })
    return Response.json({ id: 'testprediction123', status: 'starting' })
  })
  const adapter = createReplicate('fixture', fetcher)
  await adapter.submitInput('b'.repeat(64), { prompt: 'Garden', aspect_ratio: '1:1' })
  await adapter.submitInput('c'.repeat(64), { text: 'నమస్కారం', language: 'te' })
  expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).input)).toEqual([
    { prompt: 'Garden', aspect_ratio: '1:1' }, { text: 'నమస్కారం', language: 'te' },
  ])
})
