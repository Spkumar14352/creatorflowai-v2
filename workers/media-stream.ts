import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { detectMime } from '../supabase/functions/media-upload/handler.ts'

export async function inspectMedia(stream: AsyncIterable<Buffer>, limit: number) {
  const hash = createHash('sha256')
  let bytes = 0
  let header = Buffer.alloc(0)
  let tail = Buffer.alloc(0)
  for await (const chunk of stream) {
    bytes += chunk.length
    if (bytes > limit) throw new Error('Media exceeds the configured size limit')
    hash.update(chunk)
    if(chunk.length>=2)tail=Buffer.from(chunk.subarray(-2))
    else if(chunk.length)tail=Buffer.concat([tail.subarray(-1),chunk])
    if (header.length < 32) header = Buffer.concat([header, chunk.subarray(0, 32 - header.length)])
  }
  return { bytes, checksum: hash.digest('hex'), mime: detectMime(header,bytes,tail) }
}

export function inspectFile(file: string, limit: number) {
  return inspectMedia(createReadStream(file), limit)
}

export async function cachePrivateMedia(url: string, origin: string, destination: string,
  expected: { bytes: number; checksum?: string; mime: string }) {
  if (new URL(url).origin !== origin) throw new Error('Signed media origin is not approved')
  const signal = AbortSignal.timeout(45_000)
  const response = await fetch(url, { redirect: 'error', signal })
  if (!response.ok || !response.body) throw new Error('Private media could not be downloaded')
  let count = 0
  const bound = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      count += chunk.length
      callback(count > expected.bytes ? new Error('Private media exceeded its recorded size') : null, chunk)
    },
  })
  const reader=response.body.getReader()
  const chunks=Readable.from((async function*(){
    try {
      for (;;) {
        const item=await reader.read()
        if(item.done)break
        yield Buffer.from(item.value)
      }
    } finally {
      await reader.cancel().catch(()=>{})
      reader.releaseLock()
    }
  })())
  await pipeline(chunks, bound, createWriteStream(destination, { flags: 'wx' }), { signal })
  const found = await inspectFile(destination, expected.bytes)
  if (found.bytes !== expected.bytes || (expected.checksum && found.checksum !== expected.checksum) || found.mime !== expected.mime) {
    throw new Error('Stored source failed integrity verification')
  }
  return found
}
