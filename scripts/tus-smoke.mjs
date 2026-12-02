/* global console */
import {Buffer} from 'node:buffer'
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {Upload} from 'tus-js-client'

const MiB=1024*1024
const bytes=Buffer.alloc(13*MiB,0x91)
const digest=createHash('sha256')
let position=0
let objects=0
let resumedAt=null
const server=createServer(async(request,response)=>{
 response.setHeader('Tus-Resumable','1.0.0')
 if(request.method==='POST'){
  if(request.headers['upload-length']!==String(bytes.length))return response.writeHead(400).end()
  objects++
  return response.writeHead(201,{Location:'/files/fixture'}).end()
 }
 if(request.url!=='/files/fixture')return response.writeHead(404).end()
 if(request.method==='HEAD'){
  resumedAt=position
  return response.writeHead(200,{'Upload-Offset':position,'Upload-Length':bytes.length}).end()
 }
 if(request.method!=='PATCH'||Number(request.headers['upload-offset'])!==position)return response.writeHead(409).end()
 for await(const chunk of request){position+=chunk.length;digest.update(chunk)}
 response.writeHead(204,{'Upload-Offset':position}).end()
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const endpoint='http://127.0.0.1:'+server.address().port+'/files'
const config={endpoint,chunkSize:6*MiB,retryDelays:[],storeFingerprintForResuming:false}
try {
 const resume=await new Promise((resolve,reject)=>{
  const transfer=new Upload(bytes,{...config,onError:reject,onChunkComplete(_length,accepted){
   if(accepted===6*MiB)void transfer.abort().then(()=>resolve(transfer.url),reject)
  }})
  transfer.start()
 })
 assert.equal(position,6*MiB)
 await new Promise((resolve,reject)=>{
  new Upload(bytes,{...config,uploadUrl:resume,onError:reject,onSuccess:resolve}).start()
 })
 assert.equal(position,bytes.length)
 assert.equal(objects,1)
 assert.equal(resumedAt,6*MiB)
 assert.equal(digest.digest('hex'),createHash('sha256').update(bytes).digest('hex'))
 console.log('Local TUS fixture resumed 13 MiB transfer at the acknowledged 6 MiB offset and matched SHA-256.')
} finally {
 server.closeAllConnections()
 server.close()
}
