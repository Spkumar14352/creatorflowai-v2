import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const probe=promisify(execFile)
export async function verifyMp4File(cwd:string) {
  try {
    const {stdout}=await probe('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2','-enable_drefs','0','-of','json',
      '-show_entries','format=duration,format_name:stream=codec_type,codec_name,width,height','source.mp4'],{cwd,timeout:15000,maxBuffer:65536})
    const data=JSON.parse(stdout)
    return String(data.format?.format_name??'').split(',').includes('mp4')&&Number(data.format?.duration)>0&&
      Array.isArray(data.streams)&&data.streams.some((stream:{codec_type:string;codec_name:string;width:number;height:number})=>
        stream.codec_type==='video'&&stream.codec_name==='h264'&&stream.width>=144&&stream.height>=144)
  } catch { return false }
}

export async function verifyMp4(bytes:Uint8Array) {
  if(!bytes.byteLength||bytes.byteLength>8*1024*1024||String.fromCharCode(...bytes.slice(4,8))!=='ftyp')return false
  const dir=await mkdtemp(join(tmpdir(),'cfa-publishing-'))
  try {
    await writeFile(join(dir,'source.mp4'),bytes)
    return await verifyMp4File(dir)
  } finally { await rm(dir,{recursive:true,force:true}) }
}
