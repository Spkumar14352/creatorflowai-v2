import { countDays, interactions, type Values } from './metrics.ts'
export type Content=Values & {id:string;video:string;title:string;account:string;channel:string;confirmed:string;project:string;
  project_name:string;format:string;language:string|null;campaign:string|null;campaign_name:string|null;
  synced:string|null;reporting_days:number|null;export_id:string;asset_version:string|null}
export type RecommendationKind='format_followup'|'engagement_review'|'coverage'
export type Recommendation={kind:RecommendationKind;publication:string;title:string;reason:string;next:string;
  strength:'Coverage only'|'Observational';evidence:Record<string,number>;limitations:string}
const datePT=(value:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',
  year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value))
const median=(values:number[])=>{
  const sorted=[...values].sort((a,b)=>a-b)
  return (sorted[Math.floor(sorted.length/2)]+sorted[Math.floor((sorted.length-1)/2)])/2
}
export function recommendations(rows:Content[],start:string,end:string):Recommendation[] {
  const days=countDays(start,end)
  if(!Number.isInteger(days)||days<1)return []
  const ready=rows.filter((row)=>(row.reporting_days??0)===days&&row.views!=null&&datePT(row.confirmed)<=start)
  const results:Recommendation[]=[]
  const missing=rows.find((row)=>(row.reporting_days??0)<days)
  if(missing)results.push({
    kind:'coverage',publication:missing.id,title:'Review reporting coverage',reason:'This publication has fewer recorded reporting days than the selected period.',
    next:'Verify the selected dates or refresh the authorized connection.',strength:'Coverage only',
    evidence:{reportedDays:missing.reporting_days??0,selectedDays:days},
    limitations:'Missing days can reflect new content, report latency or unavailable data.',
  })
  for(const row of ready) {
    const age=countDays(datePT(row.confirmed),start)
    const peers=ready.filter((peer)=>peer.id!==row.id&&peer.account===row.account&&peer.format===row.format
      &&peer.language===row.language&&Math.abs(countDays(datePT(peer.confirmed),start)-age)<=14)
    if(peers.length<4||row.views==null||row.views<50)continue
    const typical=median(peers.map((peer)=>peer.views??0))
    if(typical>0&&row.views>=typical*1.5)results.push({
      kind:'format_followup',publication:row.id,title:'Test a follow-up in this format',
      strength:'Observational',reason:'Period views were at least 1.5× the peer median.',
      evidence:{views:row.views,peerMedianViews:typical,comparablePublications:peers.length,reportedDays:days},
      limitations:'Peers share the channel, format, language and reporting window, with publishing ages within 14 days. Selection and traffic may differ.',
      next:'Plan a related topic and hold format steady to compare the next observed result.',
    })
    const engagement=interactions(row)
    const eligiblePeers=peers.filter((peer)=>interactions(peer)!=null&&peer.views!=null&&peer.views>=50)
    if(engagement!=null&&eligiblePeers.length>=4) {
      const rate=engagement/row.views*100
      const typicalRate=median(eligiblePeers.map((peer)=>(interactions(peer)??0)/(peer.views??1)*100))
      if(typicalRate>0&&rate<=typicalRate*.5)results.push({
        kind:'engagement_review',publication:row.id,title:'Review the engagement prompt',
        strength:'Observational',reason:'Reported likes, comments and shares per 100 views were at most half the peer median.',
        evidence:{interactionsPer100Views:rate,peerMedianPer100Views:typicalRate,comparablePublications:eligiblePeers.length,views:row.views},
        limitations:'Interactions can include multiple actions by one viewer. Observational data cannot establish what caused the difference.',
        next:'Review audience comments and test one clearer audience prompt on a comparable follow-up.',
      })
    }
  }
  return results.slice(0,10)
}
