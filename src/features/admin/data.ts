export type Row={ref:string;scope:string|null;state:string;stamp:string|null;data:Record<string,unknown>}
export type Access={role:string|null;recent:boolean;modules:string[]}
export type Thread={subject:string;status:string;category:string;revision:number;
  messages:{id:string;body:string;internal:boolean;author:string;created_at:string}[]}
export const adminPages:Record<string,string>={
  overview:'Overview',customers:'Customers',workspaces:'Workspaces',billing:'Test payments',credits:'Credit accounts',
  catalog:'Billing catalog',providers:'Providers',models:'Models and pricing',jobs:'Production jobs',publishing:'Publishing',
  analytics:'Analytics sync',workers:'Worker observations',storage:'Recorded storage',agents:'Operational agents',
  support:'Support',incidents:'Incidents',privacy:'Privacy requests','feature-flags':'Feature flags',
  security:'Administrator assignments',audit:'Audit',settings:'Platform settings',
}
export function plain(value:unknown):string {
  if(value===null||value===undefined||value==='')return 'Unavailable'
  if(typeof value==='boolean')return value?'Yes':'No'
  if(typeof value==='object')return JSON.stringify(value)
  return String(value)
}
export const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export function operationalDraft(role:string,rows:Row[]) {
  const considered=rows.slice(0,25)
  const count=(state:string)=>considered.filter((row)=>row.state===state).length
  if(role==='monitoring')return {summary:considered.length+' observed worker records on this page. '+count('stale')+' stale and '+count('degraded')+' degraded according to recorded policy.',
    next:'Check heartbeat timing and run the documented operator checks.'}
  if(role==='triage')return {summary:considered.length+' active or historical incidents on this page. '+count('detected')+' detected and '+count('investigating')+' investigating.',
    next:'Begin with unresolved recorded warnings. Open the underlying authorized incident to investigate.'}
  if(role==='budget-controller')return {summary:considered.length+' credit accounts in the current view. '+considered.filter((row)=>Number(row.data.Available)<0).length+' report a negative available balance.',
    next:'Review wallet records and open an exact dual-approved adjustment only when justified.'}
  if(role==='support')return {summary:considered.length+' support records visible, including '+count('open')+' open and '+count('waiting_for_customer')+' waiting for a reply.',
    next:'Verify the ticket category and exact record, then write or review a human reply. Billing and job runbooks are available to appropriately scoped operators.'}
  if(role==='maintenance')return {summary:considered.length+' job records in this view, with '+count('failed')+' recorded failures.',
    next:'For a reproducible issue report, document the failed job ID, sanitized failure code, expected outcome and observed state. Preserve the exact input and approval evidence.'}
  return null
}
