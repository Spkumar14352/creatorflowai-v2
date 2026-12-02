export const endpoints={
  openai:'https://api.openai.com/v1/models',
  replicate:'https://api.replicate.com/v1/account',
} as const
export type Provider=keyof typeof endpoints
export const supported=(value:unknown):value is Provider=>typeof value==='string'&&Object.hasOwn(endpoints,value)
export function binding(workspace:string,provider:Provider,revision:number,keyVersion:number) {
  return JSON.stringify(['cfa-byok-v1',workspace,provider,revision,keyVersion])
}
export async function verifyProvider(provider:Provider,key:string,fetcher=fetch) {
  if(!supported(provider))return 'temporarily_unavailable'
  try {
    const response=await fetcher(endpoints[provider],{method:'GET',redirect:'error',
      signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+key}})
    if(response.status===401)return 'authentication_failed'
    if(response.status===403)return 'restricted'
    if(!response.ok)return 'temporarily_unavailable'
    const data=await response.json()
    const valid=provider==='openai'?Array.isArray(data?.data)&&data.object==='list':
      typeof data?.username==='string'&&data.username.length>0
    return valid?'verified_auth':'temporarily_unavailable'
  } catch {return 'temporarily_unavailable'}
}
export function validAvatar(value:string) {
  if(value.length>175000||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return false
  try {
    const head=atob(value.slice(22,54))
    if(!head.startsWith('\x89PNG\r\n\x1a\n')||head.slice(12,16)!=='IHDR')return false
    const size=(position:number)=>[0,1,2,3].reduce((sum,index)=>sum*256+head.charCodeAt(position+index),0)
    return [size(16),size(20)].every((size)=>size>=1&&size<=256)
  } catch {return false}
}
