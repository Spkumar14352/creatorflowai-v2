import { analyticsArtifact,type AnalyticsEvidence } from '../analytics/agent.ts'
import { agentById } from '../../src/features/agents/registry.ts'

type Reference = { id:string; hash:string }
type Revision = { id:string; version_no:number }
type Plan = { objective:string; projectName:string; projectId:string; budget:number; research:Revision[]; seo:Revision[] }
export type AgentWork = {
  id:string; workflowId:string; lease:string; planHash:string; dependencies:Reference[]; plan:Plan
  analytics?:AnalyticsEvidence
  spec:{ title?:string;role:string; definitionVersion:number; promptVersion:number; maxCredits:number; timeout:number }
}
type Artifact = { summary:string; checklist:string[] }
type Tool = (work:AgentWork)=>Artifact
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const sha=/^[a-f0-9]{64}$/
const bounded=(input:unknown,max:number):input is string=>typeof input==='string' && input.trim().length>0 && input.length<=max
const revisions=(input:unknown):input is Revision[]=>Array.isArray(input) && input.length<=10 &&
  input.every((row)=>row && uuid.test(row.id) && Number.isInteger(row.version_no) && row.version_no>=1)

const tools: Record<string,Tool> = {
  analytics: ({analytics,spec})=>analyticsArtifact(analytics,spec.title),
  orchestrator: ({plan})=>({summary:plan.projectName+' · '+plan.objective,
    checklist:['Confirm that the workspace and project are correct.','Review the exact plan before handing off to any paid or external workflow.']}),
  'project-manager': ({plan})=>({summary:'Project record for '+plan.projectName,
    checklist:['Confirm the project format and target release date in Planner.','Assign a human owner for production and final review.']}),
  'workflow-planner': ({plan})=>({summary:'Production brief for '+plan.projectName+'\n'+plan.objective,
    checklist:['Review each dependency and identify missing inputs.','Record the approved production plan and assign a reviewer.']}),
  'budget-controller': ()=>({summary:'This workflow is limited to local, deterministic checks and briefs. No provider credits are required.',
    checklist:['Open the appropriate studio to review any separate provider quote.','Keep external work paused until a human authorizes that exact offer.']}),
  research: ({plan})=>({summary:plan.research.length===0?'No saved research revisions were attached at planning time.':
    'Saved research revisions are attached. Their contents and factual claims require review.',
    checklist:['Open Research & SEO to inspect the referenced versions.','Verify the original sources before using claims in production.']}),
  strategy: ({plan})=>({summary:'Strategy brief for '+plan.projectName+'\n'+plan.objective,
    checklist:['Define the intended audience and one useful outcome.','Choose a distribution format supported by verified media.']}),
  scriptwriter: ({plan})=>({summary:'Script brief for '+plan.projectName+'\n'+plan.objective,
    checklist:['Write an opening that establishes the subject and its relevance.','Develop the main points with verified evidence.','Close with the takeaway or next action.']}),
  storyboard: ()=>({summary:'Storyboard brief for the human author. Create the reviewed scene version in the existing storyboard editor.',
    checklist:['For each scene, specify duration, visual intent, narration and on-screen text.','Record source and usage rights.','Request human review of the exact storyboard version.']}),
  prompt: ()=>({summary:'Prompt brief for the human author. Provider-specific parameters require a verified offer.',
    checklist:['Describe the subject, setting, action, camera and visual constraints.','Attach only reviewed references.']}),
  seo: ({plan})=>({summary:plan.seo.length===0?'No saved SEO versions were attached at planning time.':'Saved SEO revisions are attached for human review.',
    checklist:['Verify title, description and keywords against the exact asset.','Import an approved package through the existing workflow.']}),
  qa: ()=>({summary:'Review checklist for production readiness. A human reviewer must confirm quality and rights.',
    checklist:['Confirm the objective and saved sources.','Check language, brand, usage rights and exact artifact version.','Use Approval Center for final artifacts.']}),
  rendering: ()=>({summary:'Render handoff for a human operator. Verify an exact timeline version in the Timeline Editor.',
    checklist:['Check up to 24 clips and 90 seconds per master.','Verify 720p/24 fps compatibility and the shared 8 MiB limit.','Submit render through the existing authorized workflow.']}),
  publishing: ()=>({summary:'Publishing preparation requires a verified export and current exact-version approval.',
    checklist:['Review the checksum and destination-specific metadata in Approval Center.','Confirm account readiness in Publishing Studio.','Submit only through the existing explicit publishing authorization.']}),
  monitoring: ({dependencies})=>({summary:dependencies.length+' required task artifacts are present for this scoped step.',
    checklist:['Open workflow history to inspect the recorded states.','Check separate provider jobs from their own queue.']}),
  triage: ({plan})=>({summary:'Operator handoff for '+plan.projectName,
    checklist:['Resolve missing sources in Research & SEO.','Route access or approval issues to the relevant brand manager.','Reconcile any external jobs in their original queue.']}),
}

export function validArtifact(input:unknown):input is Artifact {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2)return false
  const {summary,checklist}=input as Record<string,unknown>
  return bounded(summary,3500)&&Array.isArray(checklist)&&checklist.length>=1&&checklist.length<=12&&checklist.every((item)=>bounded(item,400))
}

export function execute(work:AgentWork):Artifact {
  const { spec, plan, dependencies } = work
  const agent=agentById.get(spec?.role)
  if(!agent?.enabled||!agent.tools.includes('review-workflow-evidence')||!Object.hasOwn(tools,agent.id))
    throw new Error('unsupported_agent')
  if(spec.definitionVersion!==agent.version||spec.promptVersion!==agent.promptVersion||spec.maxCredits!==0||
    !Number.isFinite(plan?.budget)||plan.budget<0||!bounded(plan.objective,3000)||!bounded(plan.projectName,300)||
    !uuid.test(plan.projectId)||!sha.test(work.planHash)||!revisions(plan.research)||!revisions(plan.seo)||
    !Array.isArray(dependencies)||dependencies.some((ref)=>!ref||!uuid.test(ref.id)||!sha.test(ref.hash)))
    throw new Error('execution_failed')
  const output=tools[agent.id](work)
  if(!validArtifact(output))throw new Error('invalid_output')
  return output
}
