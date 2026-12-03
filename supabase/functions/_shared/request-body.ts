export async function readBody(request:Pick<Request,'body'|'headers'>,limit=65536) {
  if(Number(request.headers.get('content-length'))>limit)throw new Error('Request too large')
  const stream=request.body?.getReader()
  if(!stream)throw new Error('Request body required')
  const chunks:Uint8Array[]=[]
  let total=0
  try {
    for(;;) {
      const part=await stream.read()
      if(part.done)break
      total+=part.value.byteLength
      if(total>limit){await stream.cancel();throw new Error('Request too large')}
      chunks.push(part.value)
    }
  } finally {stream.releaseLock()}
  const bytes=new Uint8Array(total)
  let position=0
  for(const chunk of chunks){bytes.set(chunk,position);position+=chunk.byteLength}
  return bytes
}

export async function readJson(request:Request,limit:number):Promise<unknown> {
  const type=request.headers.get('Content-Type')?.split(';',1)[0].trim().toLowerCase()
  if(type!=='application/json')throw new Error('JSON content type required')
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBody(request,limit))) as unknown
}
