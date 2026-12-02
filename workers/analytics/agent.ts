import { countDays,dateOnly,dailySource,metricCatalog,sumKnown } from '../../src/features/analytics/metrics.ts'
import { recommendations,type Content } from '../../src/features/analytics/recommendations.ts'

export type AnalyticsEvidence={start:string;end:string;source:string;rows:Content[]}
export function analyticsArtifact(evidence:AnalyticsEvidence|undefined,step:string|undefined) {
  if(!evidence||!dateOnly(evidence.start)||!dateOnly(evidence.end)||countDays(evidence.start,evidence.end)!==28||
    evidence.source!==dailySource||!Array.isArray(evidence.rows)||evidence.rows.length<1||evidence.rows.length>20||
    evidence.rows.some((row)=>!row||typeof row.id!=='string'||typeof row.account!=='string'||typeof row.format!=='string'||
      !Number.isFinite(Date.parse(row.confirmed))||Object.keys(metricCatalog).some((metric)=>{
        const number=row[metric as keyof typeof metricCatalog]
        return number!=null&&(typeof number!=='number'||!Number.isFinite(number)||number<0)
      })))throw new Error('invalid_output')
  const range=evidence.start+' through '+evidence.end+' · YouTube Analytics daily reports.'
  const recorded=sumKnown(evidence.rows.map((row)=>row.views))
  const ideas=recommendations(evidence.rows,evidence.start,evidence.end)
  if(step==='Verify analytics snapshot')return {summary:'Verified scoped snapshot. '+range,
    checklist:['The workflow uses immutable evidence attached to the authorized plan.','Review the channel permissions before performing downstream work.']}
  if(step==='Validate provider measurements')return {summary:'Validated '+evidence.rows.length+' publication records. '+range,
    checklist:['Missing measurements remain unavailable.','Coverage may be partial; the snapshot contains at most 20 published records.']}
  if(step!=='Analyze comparable performance'&&step!=='Prepare report for human review')throw new Error('invalid_output')
  return {summary:(recorded==null?'No views recorded.':recorded+' recorded views in the snapshot.')+' '+range,
    checklist:ideas.length?ideas.slice(0,5).flatMap((item)=>[
      item.title+' · '+item.strength+'. '+item.reason,
      Object.entries(item.evidence).map(([key,value])=>key+' '+Number(value.toFixed(2))).join(' · '),
      item.next+' '+item.limitations,
    ]).slice(0,12):['No comparison met the reporting coverage and peer thresholds.','Review the report before creating any downstream draft.']}
}
