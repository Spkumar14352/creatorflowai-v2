import type { Plan } from '../src/features/assistant/plan.ts'

export type TextRequest = {model:string;format:string;language:string;prompt:string;recent?:unknown;research?:unknown}
export type TextUsage = { input:number|null;output:number|null }
export type TextResult = { reference:string|null; usage?:TextUsage; parse:()=>Plan }
export type TextAdapter = (request:TextRequest)=>Promise<TextResult>

export const textSchema = {
  type:'object',additionalProperties:false,required:['title','body','sections'],
  properties:{title:{type:'string'},body:{type:'string'},sections:{type:'array',items:{
    type:'object',additionalProperties:false,required:['heading','text'],
    properties:{heading:{type:'string'},text:{type:'string'}},
  }}},
}

export function tokenCount(value:unknown):number|null {
  return typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=10000000?value:null
}

export async function boundedJson(response:Response,limit=512*1024) {
  const reader=response.body?.getReader()
  if(!reader)throw new Error('Provider response unavailable')
  let bytes=0
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let text=''
  try {
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      bytes+=value.byteLength
      if(bytes>limit)throw new Error('Provider response exceeds limits')
      text+=decoder.decode(value,{stream:true})
    }
    return JSON.parse(text+decoder.decode())
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}
