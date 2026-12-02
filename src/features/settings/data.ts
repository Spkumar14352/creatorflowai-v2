import type {SupabaseClient} from '@supabase/supabase-js'
import type {Appearance} from '../../app/appearance'
export const contentLanguages={en:'English',te:'తెలుగు · Telugu',hi:'हिन्दी · Hindi',ta:'தமிழ் · Tamil'}
export const noticeCategories=['production','approvals','publishing','agents','billing','integrations'] as const
export const providerDirectory=[
  ['openai','OpenAI','Text drafting',true],['replicate','Replicate','Image, video and narration adapters',true],
  ['gemini','Google Gemini','Text and reasoning candidate',false],['anthropic','Anthropic Claude','Text and reasoning candidate',false],
  ['ollama','Ollama','Local text candidate',false],['comfyui','ComfyUI','Local image candidate',false],
  ['elevenlabs','ElevenLabs','Voice candidate',false],['google-tts','Google Text-to-Speech','Voice candidate',false],
  ['azure','Azure Speech','Voice candidate',false],['runway','Runway','Video candidate',false],['kling','Kling','Video candidate',false],
  ['whisper','Whisper-compatible services','Transcription candidate',false],
] as const
export type Credential={provider:string;revision:number;state:string;mask:string|null;verified_at:string|null;updated_at:string}
export type Model={model_id:string;provider:string;model_key:string;capability:string;price_id:string;credits:number;unit:string;verified_at:string;details:{languages?:string[]}}
export type WorkspaceSettings={name:string;revision?:number;timezone?:string;default_brand?:string|null;content_type?:string|null;
  content_language?:string;routing?:string;budget_project?:number;budget_workflow?:number;budget_daily?:number;budget_monthly?:number;low_credits?:number}
export type Snapshot={
  role:string|null;profile:{name:string|null;avatar:string|null}|null;
  personal:{appearance:Appearance;content_language:string;timezone:string;preferences:Record<string,unknown>}|null;
  workspace?:WorkspaceSettings;brands?:{id:string;name:string}[];credentials?:Credential[];
  team?:{user:string;role:string;name:string|null;brands:{id:string;role:string}[]}[];
  requests:{id:string;kind:string;state:string;created_at:string}[];
  storage?:{versions:number;bytes:number|null;generated:number|null};balance?:{available:number;reserved:number};
  social?:{id:string;brand_id:string;platform:string;display_name:string|null;connection_state:string;verified_at:string|null;publishing:boolean;analytics:boolean}[];
  integrations?:{billingTest:boolean;youtubePublishing:string|null;youtubeAnalytics:string|null}
}

export async function settingsSnapshot(client:SupabaseClient,workspace?:string,signal?:AbortSignal) {
  let request=client.rpc('cfa_settings_snapshot',{p_workspace:workspace??null})
  if(signal)request=request.abortSignal(signal)
  const {data,error}=await request
  if(error||!data)throw new Error('Settings could not be loaded. Check access and the Phase 6B migration.')
  return data as Snapshot
}

export function suggestModel(models:Model[],capability:string,mode:string,language?:string) {
  if(mode==='manual'||mode==='local-first')return null
  const offers=models.filter((item)=>item.capability===capability&&
    (language===undefined||item.details.languages?.includes(language)))
  if(!offers.length||new Set(offers.map((row)=>row.unit)).size!==1)return null
  // Overlapping rates for a model require operator clarification.
  if(new Set(offers.map((row)=>row.model_id)).size!==offers.length)return null
  offers.sort((left,right)=>left.credits-right.credits||left.model_key.localeCompare(right.model_key))
  if(mode==='economy')return offers[0]
  if(mode==='balanced')return offers[Math.floor((offers.length-1)/2)]
  return null
}

export async function settingsDefaults(client:SupabaseClient,workspace:string,signal?:AbortSignal) {
  let request=client.rpc('cfa_settings_defaults',{p_workspace:workspace})
  if(signal)request=request.abortSignal(signal)
  const {data,error}=await request
  if(error)throw error
  return (data??{}) as {format?:string|null;language?:string|null;zone?:string|null;brand?:string|null}
}
