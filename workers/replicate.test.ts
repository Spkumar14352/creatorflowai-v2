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
