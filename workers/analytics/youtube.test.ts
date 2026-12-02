import { describe,expect,it,vi } from 'vitest'
import { authorizationUrl,nonce,youtubeAnalyticsScope } from '../../supabase/functions/_shared/google-publishing'
import { csvCell,dateShift,delta,interactions,metricCatalog,sumKnown } from '../../src/features/analytics/metrics'
import { recommendations,type Content } from '../../src/features/analytics/recommendations'
import { analyticsArtifact } from './agent'
import { normalise,youtubeAnalytics } from './youtube'

const video='abcdefghijk'
const channel='UC'+'a'.repeat(22)
const start='2026-11-03'
const end='2026-11-30'
const headers=['day',...Object.values(metricCatalog).map((item)=>item.provider)].map((name)=>({name}))
const doc=(rows:unknown[])=>({columnHeaders:headers,rows})
const point=(date:string)=>[date,100,45,60,5,2,null,4,0]
const item=(id:number,views:number):Content=>({
  id:String(id),video,title:'Video '+id,account:channel,channel:'Brand channel',confirmed:'2026-11-01T01:00:00Z',
  project:'project',project_name:'Project',format:'documentary',language:'en',campaign:null,campaign_name:null,
  synced:'2026-12-01T01:00:00Z',reporting_days:28,export_id:'export',asset_version:'version',views,likes:5,comments:2,shares:3,
})

describe('verified analytics contracts',()=>{
  it('requests additional analytics scope only during explicit incremental consent',()=>{
    const app={clientId:'test',secret:'test',callback:'https://example.test/callback'}
    const params=(analytics:boolean)=>new URL(authorizationUrl(app,nonce(),nonce(),analytics)).searchParams
    expect(params(false).get('scope')).not.toContain(youtubeAnalyticsScope)
    expect(params(true).get('scope')).toContain(youtubeAnalyticsScope)
    expect(params(true).get('include_granted_scopes')).toBe('true')
  })
  it('normalizes measured values, keeps suppressed fields unavailable and rejects wrong report shapes',()=>{
    expect(normalise(doc([point(start)]),start,end)).toEqual([{date:start,metrics:{
      views:100,watch_minutes:45,average_view_seconds:60,likes:5,comments:2,subscribers_gained:4,subscribers_lost:0,
    }}])
    expect(()=>normalise(doc([point('2026-11-31')]),start,end)).toThrow('invalid_report')
    expect(()=>normalise(doc([[start,-1,45,60,5,2,0,4,0]]),start,end)).toThrow('invalid_report')
    expect(()=>normalise({...doc([]),columnHeaders:[...headers.slice(0,-1),headers[0]]},start,end)).toThrow('invalid_report')
  })
  it('reads only official paginated endpoints with exact channel scope and no redirects',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(doc(Array.from({length:14},(_,i)=>point(dateShift(start,i))))))
      .mockResolvedValueOnce(Response.json(doc([point(dateShift(start,14))])))
    expect(await youtubeAnalytics(fetcher).daily('test',video,start,end)).toHaveLength(15)
    const [first,second]=fetcher.mock.calls.map(([url])=>new URL(String(url)))
    expect(first.origin).toBe('https://youtubeanalytics.googleapis.com')
    expect(first.searchParams.get('ids')).toBe('channel==MINE')
    expect(first.searchParams.get('filters')).toBe('video=='+video)
    expect(second.searchParams.get('startIndex')).toBe('15')
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('error')
  })
  it('rejects a failed second page so incomplete pages cannot be committed',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(doc(Array.from({length:14},(_,i)=>point(dateShift(start,i))))))
      .mockResolvedValueOnce(new Response(null,{status:429}))
    await expect(youtubeAnalytics(fetcher).daily('test',video,start,end)).rejects.toThrow('rate_limited')
  })
  it('excludes private videos and classifies token failures',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({items:[{
      id:video,snippet:{channelId:channel},status:{privacyStatus:'private'},
    }]})).mockResolvedValueOnce(Response.json({items:[{
      id:video,snippet:{channelId:channel},status:{privacyStatus:'public'},statistics:{viewCount:'200',likeCount:'7'},
    }]})).mockResolvedValueOnce(new Response(null,{status:401}))
    expect(await youtubeAnalytics(fetcher).content('test',video,channel)).toBeNull()
    expect(await youtubeAnalytics(fetcher).content('test',video,channel)).toEqual({views:200,likes:7})
    await expect(youtubeAnalytics(fetcher).content('test',video,channel)).rejects.toThrow('permission_required')
  })
  it('keeps missing metrics and undefined comparisons separate from measured zero',()=>{
    expect(sumKnown([null,undefined])).toBeNull()
    expect(sumKnown([0,undefined])).toBe(0)
    expect(interactions({likes:2,comments:1})).toBeNull()
    expect(delta(100,0)).toBeNull()
    expect(delta(150,100)).toBe(50)
  })
  it('requires age, scope, coverage and peer thresholds before making suggestions',()=>{
    const rows=[item(0,200),...[1,2,3,4].map((id)=>item(id,100))]
    expect(recommendations(rows.slice(0,4),start,end)).toEqual([])
    expect(recommendations(rows,start,end)[0]).toMatchObject({kind:'format_followup',strength:'Observational',
      evidence:{views:200,peerMedianViews:100,comparablePublications:4}})
    expect(recommendations(rows.map((row)=>({...row,reporting_days:1})),start,end)).toHaveLength(1)
    expect(recommendations(rows.map((row)=>({...row,account:row.id})),start,end)).toEqual([])
    const report=analyticsArtifact({start,end,source:'youtube_analytics_daily_v1',rows},'Prepare report for human review')
    expect(report.summary).toContain('600 recorded views')
    expect(report.checklist.some((line)=>line.includes('peerMedianViews 100'))).toBe(true)
    expect(()=>analyticsArtifact({start,end,source:'untrusted',rows},'Prepare report for human review')).toThrow('invalid_output')
  })
  it('quotes spreadsheet formulas, control characters and quotes',()=>{
    expect(csvCell(' =HYPERLINK("x")')).toBe('"\' =HYPERLINK(""x"")"')
    expect(csvCell('\tplain')).toBe('"\'\tplain"')
    expect(csvCell('-12')).toBe('"\'-12"')
    expect(csvCell(-12)).toBe('-12')
    expect(csvCell(null)).toBe('""')
  })
})
