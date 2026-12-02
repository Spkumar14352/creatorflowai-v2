export const dailySource='youtube_analytics_daily_v1'
export const metricCatalog={
  views:{name:'Views',provider:'views',unit:'count',aggregation:'sum'},
  watch_minutes:{name:'Watch time',provider:'estimatedMinutesWatched',unit:'minutes',aggregation:'sum'},
  average_view_seconds:{name:'Average view duration',provider:'averageViewDuration',unit:'seconds',aggregation:'views-weighted mean'},
  likes:{name:'Likes',provider:'likes',unit:'count',aggregation:'sum'},
  comments:{name:'Comments',provider:'comments',unit:'count',aggregation:'sum'},
  shares:{name:'Shares',provider:'shares',unit:'count',aggregation:'sum'},
  subscribers_gained:{name:'Subscribers gained',provider:'subscribersGained',unit:'count',aggregation:'sum'},
  subscribers_lost:{name:'Subscribers lost',provider:'subscribersLost',unit:'count',aggregation:'sum'},
} as const
export type Metric=keyof typeof metricCatalog
export type Values=Partial<Record<Metric,number|null>>
export type Daily=Values & {day:string}
export const sumKnown=(values:(number|null|undefined)[])=>{
  const known=values.filter((value):value is number=>typeof value==='number'&&Number.isFinite(value))
  return known.length?known.reduce((total,value)=>total+value,0):null
}
export const interactions=(row:Values)=>row.likes==null||row.comments==null||row.shares==null?null:row.likes+row.comments+row.shares
export const subscriberNet=(row:Values)=>row.subscribers_gained==null||row.subscribers_lost==null?null:row.subscribers_gained-row.subscribers_lost
export function delta(current:number|null,previous:number|null) {
  return current===null||previous===null||previous===0?null:(current-previous)/Math.abs(previous)*100
}
export function dateShift(day:string,offset:number) {
  const date=new Date(day+'T12:00:00Z')
  if(!Number.isFinite(date.valueOf()))return ''
  date.setUTCDate(date.getUTCDate()+offset)
  return date.toISOString().slice(0,10)
}
export const providerToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',
  year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
export const dateOnly=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&dateShift(value,0)===value
export const countDays=(start:string,end:string)=>Math.floor((Date.parse(end)-Date.parse(start))/86400000)+1
export const formatValue=(value:number|null|undefined)=>value==null?'Unavailable':new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(value)
export function csvCell(value:unknown) {
  if(value==null)return '""'
  if(typeof value==='number')return Number.isFinite(value)?String(value):'""'
  const text=String(value)
  return '"'+(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)?"'":'')+text.replaceAll('"','""')+'"'
}
