export const googleScopes = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
]
export const youtubeAnalyticsScope = 'https://www.googleapis.com/auth/yt-analytics.readonly'
const youtubeHost = 'https://www.googleapis.com'
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
const channelId = /^UC[A-Za-z0-9_-]{22}$/
export const videoId = /^[A-Za-z0-9_-]{11}$/
export const statePattern = /^[A-Za-z0-9_-]{43}$/

export type Credentials = { access: string; refresh: string; expiry: string; scopes: string[] }
export type GoogleApp = { clientId:string; secret:string; callback:string }
type Identity = { id:string; name:string; profile:string|null }
type ProviderErrorCode = 'expired'|'permission_required'|'rate_limited'|'ambiguous'|'provider_failed'|'session_unavailable'
export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  constructor(code: ProviderErrorCode) {
    super(code)
    this.code = code
  }
}

function encode(bytes:Uint8Array) {
  return btoa(Array.from(bytes,(byte)=>String.fromCharCode(byte)).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
function decode(encoded:string) {
  return Uint8Array.from(atob(encoded.replaceAll('-','+').replaceAll('_','/')), (char)=>char.charCodeAt(0))
}
export function nonce() { return encode(crypto.getRandomValues(new Uint8Array(32))) }
export async function digest(bytes:Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),(byte)=>byte.toString(16).padStart(2,'0')).join('')
}
export const stateHash = (state:string)=>digest(new TextEncoder().encode(state))
export async function challenge(verifier:string) {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
}

export async function vault(secret:string) {
  const key=decode(secret)
  if(key.byteLength!==32)throw new Error('CFA_PUBLISHING_VAULT_KEY must encode 32 bytes')
  const cryptoKey=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt'])
  return {
    async seal(value:unknown, context:string) {
      const nonce=crypto.getRandomValues(new Uint8Array(12))
      const bytes=new TextEncoder().encode(JSON.stringify(value))
      const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:new TextEncoder().encode(context)},cryptoKey,bytes)
      return encode(nonce)+'.'+encode(new Uint8Array(encrypted))
    },
    async open<T>(sealed:string,context:string) {
      const [iv,payload,...rest]=sealed.split('.')
      if(!iv||!payload||rest.length)throw new Error('Invalid protected data')
      const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:new TextEncoder().encode(context)},cryptoKey,decode(payload))
      return JSON.parse(new TextDecoder().decode(bytes)) as T
    },
  }
}

export function credentialContext(brand:string,external:string) {
  return 'youtube:'+brand+':'+external
}

export function authorizationUrl(app:GoogleApp,state:string,codeChallenge:string,analytics=false) {
  if(!statePattern.test(state)||!statePattern.test(codeChallenge))throw new Error('Invalid OAuth request')
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search=new URLSearchParams({client_id:app.clientId,redirect_uri:app.callback,response_type:'code',
    scope:(analytics?[...googleScopes,youtubeAnalyticsScope]:googleScopes).join(' '),
    ...(analytics?{include_granted_scopes:'true'}:{}),state,code_challenge:codeChallenge,code_challenge_method:'S256',
    access_type:'offline',prompt:'consent select_account'}).toString()
  return url.href
}

export function stateCookie(state:string) { return '__Host-cfa-oauth-'+state.slice(0,20) }
export function callbackMatches(state:string,cookies:string|null) {
  return statePattern.test(state)&&Boolean(cookies?.split(';').some((cookie)=>cookie.trim()===stateCookie(state)+'='+state))
}

export function uploadEndpoint(reference:string) {
  const url=URL.parse(reference)
  if(!url||url.origin!==youtubeHost||url.username||url.password||url.hash||
    !['/upload/youtube/v3/videos','/resumable/upload/youtube/v3/videos'].includes(url.pathname)
    || !/^[A-Za-z0-9_.-]{8,1024}$/.test(url.searchParams.get('upload_id')??'')) throw new ProviderError('session_unavailable')
  return url.href
}

export function retryDelay(value:string|null, now=Date.now()) {
  if(!value)return 1000
  const duration=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-now
  return Number.isFinite(duration)?Math.max(250,Math.min(5000,duration)):1000
}

export function createGoogle(app:GoogleApp, fetcher=fetch) {
  async function json(url:string,access:string) {
    for(let attempt=0;attempt<3;attempt+=1) {
      const response=await fetcher(url,{headers:{Authorization:`Bearer ${access}`},redirect:'error',signal:AbortSignal.timeout(15000)})
      if(response.status===429&&attempt<2) {
        await new Promise((resolve)=>setTimeout(resolve,retryDelay(response.headers.get('Retry-After'))))
        continue
      }
      if(!response.ok)await fail(response)
      return await response.json()
    }
    throw new ProviderError('rate_limited')
  }
  async function credentials(values:Record<string,string>, prior?:Credentials) {
    const response=await fetcher(tokenEndpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:app.clientId,client_secret:app.secret,...values})})
    if(!response.ok) {
      const failure=await response.json().catch(()=>null)
      if(failure?.error==='invalid_grant')throw new ProviderError('expired')
      if(response.status===429)throw new ProviderError('rate_limited')
      throw new ProviderError('ambiguous')
    }
    const value=await response.json()
    const result={access:value.access_token,refresh:value.refresh_token??prior?.refresh,
      scopes:typeof value.scope==='string'?value.scope.split(/\s+/):prior?.scopes??[],
      expiry:new Date(Date.now()+Number(value.expires_in)*1000).toISOString()}
    if(typeof result.access!=='string'||typeof result.refresh!=='string'||!googleScopes.every((scope)=>result.scopes.includes(scope)))
      throw new ProviderError('permission_required')
    return result as Credentials
  }
  return {
    redeem: (code:string,verifier:string)=>credentials({code,code_verifier:verifier,redirect_uri:app.callback,grant_type:'authorization_code'}),
    refresh: (prior:Credentials)=>credentials({refresh_token:prior.refresh,grant_type:'refresh_token'},prior),
    async channel(access:string,expected?:string):Promise<Identity> {
      const result=await json(youtubeHost+'/youtube/v3/channels?part=snippet&mine=true&maxResults=50',access)
      if(!Array.isArray(result.items))throw new ProviderError('permission_required')
      const row=expected?result.items.find((item:{id:string})=>item.id===expected):result.items.length===1?result.items[0]:null
      if(!row||!channelId.test(row.id)||typeof row.snippet?.title!=='string')throw new ProviderError('permission_required')
      const picture=typeof row.snippet.thumbnails?.default?.url==='string'?URL.parse(row.snippet.thumbnails.default.url):null
      return {id:row.id,name:row.snippet.title.slice(0,160),profile:picture?.protocol==='https:'&&!picture.username&&!picture.password&&
        (picture.hostname==='googleusercontent.com'||picture.hostname.endsWith('.googleusercontent.com'))?picture.href:null}
    },
    async startUpload(access:string, size:number, settings:YoutubeSettings) {
      const response=await fetcher(youtubeHost+'/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{
        method:'POST',headers:{Authorization:`Bearer ${access}`,'Content-Type':'application/json; charset=UTF-8',
          'X-Upload-Content-Length':String(size),'X-Upload-Content-Type':'video/mp4'},
        body:JSON.stringify({snippet:{title:settings.title,description:settings.description,tags:settings.tags,categoryId:settings.category},
          status:{privacyStatus:settings.privacy,selfDeclaredMadeForKids:settings.madeForKids,containsSyntheticMedia:settings.synthetic}}),
        redirect:'error',signal:AbortSignal.timeout(15000),
      })
      if(!response.ok)await fail(response)
      return uploadEndpoint(response.headers.get('Location')??'')
    },
    async session(reference:string,access:string,size:number,bytes?:Uint8Array<ArrayBuffer>,offset=0) {
      return resumableTransfer(fetcher,reference,access,size,bytes?.slice(offset),offset)
    },
    async uploadChunk(reference:string,access:string,size:number,bytes:Uint8Array<ArrayBuffer>,offset:number) {
      if (!bytes.length || (offset+bytes.length<size && bytes.length%(256*1024)!==0)) {
        throw new ProviderError('session_unavailable')
      }
      return resumableTransfer(fetcher,reference,access,size,bytes,offset)
    },
    async inspect(access:string,id:string,external:string,visibility:string) {
      if(!videoId.test(id)||!channelId.test(external))throw new ProviderError('provider_failed')
      const query=new URLSearchParams({id,part:'snippet,status,processingDetails'})
      const response=await json(youtubeHost+'/youtube/v3/videos?'+query,access)
      const row=Array.isArray(response?.items)?response.items.find((entry:{id:string})=>entry.id===id):null
      if(!row)return 'pending'
      if(row.snippet?.channelId!==external||['failed','rejected','deleted'].includes(row.status?.uploadStatus)||
        ['failed','terminated'].includes(row.processingDetails?.processingStatus))return 'failed'
      return row.status?.privacyStatus===visibility&&row.status?.uploadStatus==='processed'&&
        row.processingDetails?.processingStatus==='succeeded'?'confirmed':'pending'
    },
  }
}

async function fail(response:Response):Promise<never> {
  if(response.status===401)throw new ProviderError('expired')
  if(response.status===429)throw new ProviderError('rate_limited')
  if(response.status===403) {
    const body=await response.json().catch(()=>null)
    const reason=body?.error?.errors?.[0]?.reason
    if(['quotaExceeded','rateLimitExceeded','userRateLimitExceeded','dailyLimitExceeded'].includes(reason))throw new ProviderError('rate_limited')
    throw new ProviderError('permission_required')
  }
  throw new ProviderError(response.status>=500?'ambiguous':'provider_failed')
}

async function resumableTransfer(fetcher:typeof fetch,reference:string,access:string,size:number,
 bytes?:Uint8Array<ArrayBuffer>,offset=0) {
 if(!Number.isSafeInteger(size)||size<1||!Number.isSafeInteger(offset)||offset<0||
   (bytes&&(!bytes.length||offset+bytes.length>size)))throw new ProviderError('session_unavailable')
 const end=offset+(bytes?.length??0)
 const response=await fetcher(uploadEndpoint(reference),{method:'PUT',redirect:'manual',
  signal:AbortSignal.timeout(90000),headers:{Authorization:`Bearer ${access}`,
   'Content-Range':bytes?`bytes ${offset}-${end-1}/${size}`:`bytes */${size}`,
   'Content-Length':String(bytes?.length??0),...(bytes?{'Content-Type':'video/mp4'}:{})},body:bytes})
 if(response.status===308) {
   if(response.headers.has('Location'))throw new ProviderError('session_unavailable')
   const range=response.headers.get('Range')
   const match=range?.match(/^bytes=0-(\d+)$/)
   const next=match?Number(match[1])+1:0
   if((range&&!match)||!Number.isSafeInteger(next)||next<offset||next>=size||(bytes&&(next>end||next===offset)))
    throw new ProviderError('session_unavailable')
   return {offset:next,id:null}
 }
 if(response.status===404||response.status===410)throw new ProviderError('session_unavailable')
 if(response.status!==200&&response.status!==201)await fail(response)
 if(bytes&&end!==size)throw new ProviderError('ambiguous')
 const result=await response.json()
 if(!videoId.test(result?.id??''))throw new ProviderError('ambiguous')
 return {offset:size,id:result.id as string}
}

export type YoutubeSettings = { title:string;description:string;tags:string[];category:string;
  privacy:'private'|'public'|'unlisted';madeForKids:boolean;synthetic:boolean }
