import {boundedJson} from '../text-execution.ts'
import { dateOnly, metricCatalog, type Metric, type Values } from '../../src/features/analytics/metrics.ts'

type Fault='transient'|'rate_limited'|'permission_required'|'invalid_report'
export class AnalyticsError extends Error {
  readonly code:Fault
  constructor(code:Fault){super(code);this.code=code}
}
export type Point={date:string;metrics:Values}
const fields=Object.entries(metricCatalog) as [Metric,(typeof metricCatalog)[Metric]][]
const idPattern=/^[A-Za-z0-9_-]{11}$/
const channelPattern=/^UC[A-Za-z0-9_-]{22}$/
const size=14
function object(value:unknown):Record<string,unknown>|null {
  return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null
}
export function normalise(data:unknown,start:string,end:string):Point[] {
  const response=object(data)
  if(!response||!Array.isArray(response.columnHeaders)||response.columnHeaders.length!==fields.length+1)
    throw new AnalyticsError('invalid_report')
  const columns=response.columnHeaders.map((item)=>object(item)?.name)
  if(new Set(columns).size!==columns.length||!columns.includes('day')||fields.some(([,value])=>!columns.includes(value.provider)))
    throw new AnalyticsError('invalid_report')
  const rows=response.rows
  if(rows===undefined)return []
  if(!Array.isArray(rows)||rows.length>size)throw new AnalyticsError('invalid_report')
  return rows.map((row)=>{
    if(!Array.isArray(row)||row.length!==columns.length)throw new AnalyticsError('invalid_report')
    const date=row[columns.indexOf('day')]
    if(typeof date!=='string'||!dateOnly(date)||date<start||date>end)throw new AnalyticsError('invalid_report')
    const metrics:Values={}
    for(const [key,field] of fields) {
      const val=row[columns.indexOf(field.provider)]
      if(val===null)continue
      if(typeof val!=='number'||!Number.isFinite(val)||val<0||val>Number.MAX_SAFE_INTEGER||
        (field.unit==='count'&&!Number.isSafeInteger(val)))throw new AnalyticsError('invalid_report')
      metrics[key]=val
    }
    return {date,metrics}
  })
}

export function youtubeAnalytics(fetcher=fetch) {
  async function request(url:URL,token:string) {
    let response:Response
    try {
      response=await fetcher(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)})
    } catch {throw new AnalyticsError('transient')}
    if(response.status===429)throw new AnalyticsError('rate_limited')
    if(response.status===401)throw new AnalyticsError('permission_required')
    if(response.status===403) {
      const body=await boundedJson(response,65536).catch(()=>null)
      if(['quotaExceeded','dailyLimitExceeded','rateLimitExceeded','userRateLimitExceeded'].includes(body?.error?.errors?.[0]?.reason)) {
        throw new AnalyticsError('rate_limited')
      }
      throw new AnalyticsError('permission_required')
    }
    if(response.status>=500)throw new AnalyticsError('transient')
    if(!response.ok)throw new AnalyticsError('invalid_report')
    try {return await boundedJson(response,262144) as unknown} catch {throw new AnalyticsError('invalid_report')}
  }
  return {
    async content(token:string,video:string,channel:string) {
      if(!idPattern.test(video)||!channelPattern.test(channel))throw new AnalyticsError('invalid_report')
      const url=new URL('https://www.googleapis.com/youtube/v3/videos')
      url.search=new URLSearchParams({part:'snippet,status,statistics',id:video}).toString()
      const response=object(await request(url,token))
      if(!Array.isArray(response?.items))throw new AnalyticsError('invalid_report')
      if(response.items.length===0)return null
      const item=object(response.items[0])
      if(response.items.length!==1||item?.id!==video||object(item.snippet)?.channelId!==channel)throw new AnalyticsError('invalid_report')
      const privacy=object(item.status)?.privacyStatus
      if(privacy!=='private'&&privacy!=='public'&&privacy!=='unlisted')throw new AnalyticsError('invalid_report')
      if(privacy==='private')return null
      const counters=object(item.statistics)
      const snapshot:Values={}
      for(const [provider,metric] of [['viewCount','views'],['likeCount','likes'],['commentCount','comments']] as const) {
        const value=counters?.[provider]
        if(typeof value==='string'&&/^\d+$/.test(value)&&Number.isSafeInteger(Number(value)))snapshot[metric]=Number(value)
      }
      return snapshot
    },
    async daily(token:string,video:string,start:string,end:string) {
      if(!idPattern.test(video)||!dateOnly(start)||!dateOnly(end)||end<start)throw new AnalyticsError('invalid_report')
      const all=new Map<string,Point>()
      for(let page=0;page<4;page+=1) {
        const url=new URL('https://youtubeanalytics.googleapis.com/v2/reports')
        url.search=new URLSearchParams({ids:'channel==MINE',startDate:start,endDate:end,dimensions:'day',filters:'video=='+video,
          metrics:fields.map(([,field])=>field.provider).join(','),sort:'day',maxResults:String(size),startIndex:String(1+page*size)}).toString()
        const rows=normalise(await request(url,token),start,end)
        for(const point of rows) {
          if(all.has(point.date))throw new AnalyticsError('invalid_report')
          all.set(point.date,point)
        }
        if(rows.length<size)return [...all.values()]
      }
      throw new AnalyticsError('invalid_report')
    },
  }
}
