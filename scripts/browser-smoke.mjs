import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import axe from 'axe-core'

const socket=createServer()
socket.listen(0,'127.0.0.1')
await once(socket,'listening')
const port=socket.address().port
await new Promise((resolve)=>socket.close(resolve))
const base='http://127.0.0.1:'+port
const assetDir=process.env.CFA_BROWSER_EVIDENCE
if(assetDir)mkdirSync(assetDir,{recursive:true})
const dist=mkdtempSync(join(tmpdir(),'cfa-browser-'))
const env={...process.env,VITE_SUPABASE_URL:'https://example.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'}
const vite='node_modules/vite/bin/vite.js'
const built=spawnSync(process.execPath,[vite,'build','--outDir',dist,'--emptyOutDir'],{env,encoding:'utf8',timeout:30000})
if(built.status!==0){
 rmSync(dist,{recursive:true,force:true})
 throw Error(built.stderr||'Fixture build failed')
}
const dev=spawn(process.execPath,[vite,'preview','--outDir',dist,'--host','127.0.0.1','--port',String(port),'--strictPort'],{stdio:'ignore'})
let browser
try {
 let available=false
 for(let attempt=0;attempt<40;attempt++){
  try {if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok){available=true;break}} catch {await delay(250)}
 }
 assert.ok(available,'Fixture frontend must start')
 browser=await chromium.launch(process.env.CFA_CHROMIUM?{executablePath:process.env.CFA_CHROMIUM}:{})
 for(const viewport of [{width:1440,height:900},{width:820,height:1024},{width:390,height:844}]){
  const page=await browser.newPage({viewport,reducedMotion:'reduce'})
  page.setDefaultTimeout(8000)
  const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'fixture@example.test',
   app_metadata:{},user_metadata:{},created_at:'2026-12-02T00:00:00.000Z'}
  const exp=Math.floor(Date.now()/1000)+3600
  const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({sub:user.id,exp})).toString('base64url')+'.fixture'
  let onboarded=false
  let failNext=true
  const projects=[]
  const series=[]
  const vault=[]
  const errors=[]
  let adminDataRequests=0
  page.on('pageerror',(error)=>errors.push(error.message))
  await page.route('**/*',async(route)=>{
   const url=new URL(route.request().url())
   if(url.origin===base)return route.continue()
   if(url.origin!=='https://example.supabase.co')return route.abort()
   const endpoint=url.pathname.split('/').at(-1)
   const reply=(json,status=200)=>route.fulfill({json,status})
   if(endpoint==='signup')return reply(user)
   if(endpoint==='token'){
    if(failNext){failNext=false;return reply({message:'Fixture rejection'},400)}
    return reply({access_token:token,refresh_token:'fixture',expires_in:3600,expires_at:exp,token_type:'bearer',user})
   }
   if(endpoint==='user')return reply(user)
   if(endpoint==='workspaces')return reply(onboarded?[{id:'workspace', name:'Readiness team'}]:[])
   if(endpoint==='brands')return reply(onboarded?[{id:'brand',name:'Readiness brand',workspace_id:'workspace'}]:[])
   if(endpoint==='cfa_onboard'){onboarded=true;return reply('brand')}
   if(endpoint==='cfa_settings_defaults')return reply({format:'short_video',language:'te',zone:'Asia/Kolkata'})
   if(endpoint==='cfa_write_project'){
    const body=route.request().postDataJSON()
    assert.equal(body.p_brand_id,'brand')
    assert.equal(body.p_brief.language,'te')
    assert.match(body.p_name,/తెలుగు/)
    projects.push({id:'project',brand_id:'brand',name:body.p_name,brief:body.p_brief,content_type:body.p_content_type,
     status:'draft',created_at:user.created_at,archived_at:null})
    return reply('project')
   }
   if(endpoint==='projects')return reply(projects)
   if(endpoint==='factory_series')return reply(series.map((row)=>({id:row.series_id,revision:row.revision})))
   if(endpoint==='factory_series_versions')return reply(series)
   if(endpoint==='factory_vault')return reply(vault.map((row)=>({id:row.vault_id,revision:row.revision})))
   if(endpoint==='factory_vault_versions')return reply(vault)
   if(endpoint==='cfa_factory_schedule_forecast')return reply([])
   if(endpoint==='cfa_factory_save_automation'){
    const payload=route.request().postDataJSON()
    assert.equal(payload.p_mode,'provider_free')
    assert.equal(payload.p_enabled,false)
    assert.equal(payload.p_expected,0)
    return reply(1)
   }
   if(endpoint==='factory_episodes')return reply([{id:'episode',topic_id:'topic',project_id:'project',series_revision:1,target_seconds:45,planned_date:null}])
   if(endpoint==='factory_topics')return reply([{id:'topic',title:'Telugu test episode',state:'approved',series_id:'series',format:'short'}])
   if(endpoint==='cfa_studio_status')return reply({enabled:true,variants:[]})
   if(endpoint==='fixture-image.png')return route.fulfill({status:200,contentType:'image/png',
     body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64')})
   if(endpoint==='media-download')return reply({url:'https://example.supabase.co/fixture-image.png'})
   if(endpoint==='studio_drafts'&&url.searchParams.get('studio')==='eq.carousel')return reply([{
    id:'campaign-carousel',version_no:1,brand_version_id:null,configuration:{title:'Synthetic product campaign',preset:'square',
     slides:[{id:'slide-1',headline:'Test product',body:'Synthetic description',imageId:''},
      {id:'slide-2',headline:'Product details',body:'Synthetic description',imageId:''}]},
   }])
   if(endpoint==='studio_product_revisions'||endpoint==='studio_transcript_revisions')return reply([])
   if(endpoint==='cfa_studio_prepare_variant'){
    const body=route.request().postDataJSON()
    assert.equal(body.p_kind,'repurpose')
    assert.equal(body.p_duration,15000)
    return reply('variant')
   }
   if(endpoint==='cfa_factory_production_status')return reply({enabled:true,plans:[{
    id:'plan',revision:1,plan_hash:'a'.repeat(64),decision:null,status:null,stage:null,
    plan:{script:'తెలుగు fixture script',profile:'portrait-720',durationMs:45000,timeline:[]},
   }]})
   if(endpoint==='blueprint_versions')return reply([{id:'reviewed-board',version_no:2}])
   if(endpoint==='blueprint_scenes')return reply([{scene_id:'scene-1',blueprint_version_id:'reviewed-board',position:0,duration_ms:45000}])
   if(endpoint==='cfa_factory_prepare_scenes'){
    const payload=route.request().postDataJSON()
    assert.equal(payload.p_storyboard,'reviewed-board')
    assert.equal(payload.p_scenes[0].asset,'scene-image')
    return reply('plan')
   }
   if(endpoint==='cfa_factory_review_production'){
    const payload=route.request().postDataJSON()
    assert.equal(payload.p_hash,'a'.repeat(64))
    assert.equal(payload.p_decision,'approved')
    return reply(null)
   }

   if(endpoint==='cfa_factory_save_series'){
    const body=route.request().postDataJSON()
    assert.equal(body.p_brand,'brand')
    assert.equal(body.p_language,'te')
    series.push({series_id:'series',revision:1,name:body.p_name,language:body.p_language,short_seconds:body.p_short,long_seconds:body.p_long,editorial:body.p_editorial})
    return reply('series')
   }
   if(endpoint==='cfa_factory_save_vault'){
    const body=route.request().postDataJSON()
    assert.equal(body.p_brand,'brand')
    assert.equal(body.p_url,'https://example.test/guide')
    vault.push({vault_id:'source',revision:1,title:body.p_title,category:body.p_category,source_url:body.p_url,
     evidence:body.p_evidence,verification:body.p_verification,research_source_id:null})
    return reply('source')
   }
   if(endpoint==='cfa_platform_access')return reply({role:null,modules:[],recent:false})
   if(endpoint==='factors')return reply([])
   if(['cfa_platform_overview','cfa_platform_list','cfa_release_observations','cfa_release_control_summary'].includes(endpoint))adminDataRequests+=1
   if(endpoint==='asset_versions'&&url.searchParams.has('mime_type'))return reply([
    {id:'scene-image',mime_type:'image/png',version_no:1,media_assets:{name:'First scene'}},
    {id:'audio-wave',mime_type:'audio/wav',version_no:1,media_assets:{name:'Narration track'}},
    {id:'clip-video',asset_id:'clip-asset',mime_type:'video/mp4',version_no:1,media_assets:{name:'Verified clip'}},
   ])
   if(endpoint==='asset_versions'||endpoint==='timeline_versions')return reply([])
   if(endpoint==='cfa_billing_overview')return reply({balance:{available:0,reserved:0},configured:false,catalog:[],
    orders:[],ledger:[],rates:[],totals:{purchased:0,granted:0,consumed:0,released:0,refunds:0}})
   return reply([])
  })
  async function accessibility(label) {
   await page.addScriptTag({content:axe.source})
   const violations=await page.evaluate(async()=> (await window.axe.run({runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa']})).violations
    .map((item)=>({id:item.id,targets:item.nodes.map((node)=>node.target)})))
   assert.deepEqual(violations,[],label)
  }
  await page.goto(base)
  await page.getByRole('heading',{name:'Sign in to CreatorFlowAI'}).waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Skip to content')
  await page.keyboard.press('Tab')
  await accessibility('sign-in')
  await page.getByRole('button',{name:'Create an account'}).click()
  await page.getByRole('heading',{name:'Create an account',exact:true}).waitFor()
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill('fixture-password')
  await page.getByRole('button',{name:'Create account',exact:true}).click()
  await page.getByText(/Check your inbox/).waitFor()
  await page.getByRole('button',{name:'Back to sign in'}).click()
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill('fixture-password')
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.getByText(/could not complete/).waitFor()
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.getByRole('heading',{name:'Set up your workspace'}).waitFor()
  await page.getByLabel('Workspace name').fill('Readiness team')
  await page.getByLabel('Brand name').fill('Readiness brand')
  await page.getByRole('button',{name:'Create workspace'}).click()
  await page.getByRole('heading',{name:'Welcome to your studio.'}).waitFor()
  await page.goto(base+'/projects')
  await page.getByText('No projects found.').waitFor()
  await page.goto(base+'/projects/new?format=short_video')
  const next=page.getByRole('button',{name:'Continue'})
  await next.click()
  await page.getByLabel('Project name').fill('తెలుగు readiness')
  await page.getByLabel('Brief').fill('English and తెలుగు fixture')
  await next.click()
  await page.getByLabel('Content language').selectOption('te')
  await next.click()
  await page.getByRole('button',{name:'Create project',exact:true}).click()
  await page.getByRole('heading',{name:'Edit project'}).waitFor()
  await page.goto(base+'/projects')
  await page.getByRole('link',{name:'తెలుగు readiness'}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.getByLabel('Appearance').selectOption(viewport.width<500?'dark':'light')
  await accessibility('projects')
  if(assetDir)await page.screenshot({path:assetDir+'/projects-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/content-factory/series')
  await page.getByRole('button',{name:'Use AI Shortcut Telugu template'}).click()
  await page.getByRole('button',{name:'Save series version'}).click()
  await page.getByRole('status').filter({hasText:'Series version saved.'}).waitFor()
  await page.getByText('AI Shortcut Telugu',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await accessibility('series manager')
  if(assetDir)await page.screenshot({path:assetDir+'/factory-series-'+viewport.width+'.png',fullPage:true})
  await page.getByRole('link',{name:'Virtual Vault',exact:true}).click()
  await page.getByLabel('Title',{exact:true}).fill('Official public guide')
  await page.getByLabel('Category',{exact:true}).fill('Tutorial')
  await page.getByLabel('HTTPS source URL').fill('https://example.test/guide')
  await page.getByRole('button',{name:'Save source revision'}).click()
  await page.getByText('Official public guide',{exact:true}).waitFor()
  await accessibility('virtual vault')
  if(assetDir)await page.screenshot({path:assetDir+'/factory-vault-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/content-factory/schedules')
  await page.getByRole('heading',{name:'Automation Center'}).waitFor()
  await page.getByLabel('Automation series').selectOption('series')
  await page.getByLabel('Automation mode').selectOption('provider_free')
  await page.getByLabel('Policy start').fill('2026-12-03')
  await page.getByRole('button',{name:'Save policy revision'}).click()
  await page.getByRole('status').filter({hasText:'Automation policy revision saved.'}).waitFor()
  await accessibility('automation policies')
  if(assetDir)await page.screenshot({path:assetDir+'/factory-automation-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/content-factory/pipeline')
  await page.getByRole('heading',{name:'Production Pipeline'}).waitFor()
  await page.getByText('Revision 1 · Waiting for review',{exact:true}).click()
  await page.getByRole('button',{name:'Approve exact plan'}).click()
  await page.getByRole('status').filter({hasText:'Exact plan approved.'}).waitFor()
  await page.getByRole('button',{name:'Prepare production plan'}).click()
  await page.getByLabel('Reviewed storyboard').selectOption('reviewed-board')
  await page.getByLabel('Verified scene visual').selectOption('scene-image')
  await page.locator('select[name=narration]').selectOption('audio-wave')
  await page.getByLabel('Script',{exact:true}).fill('తెలుగు fixture')
  if(assetDir)await page.screenshot({path:assetDir+'/factory-scenes-'+viewport.width+'.png',fullPage:true})
  await page.getByRole('button',{name:'Save plan for review'}).click()
  await page.getByRole('status').filter({hasText:'Production plan saved for review.'}).waitFor()
  await accessibility('episode production')
  if(assetDir)await page.screenshot({path:assetDir+'/factory-production-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/repurpose')
  await page.getByRole('heading',{name:'Video Repurposing'}).waitFor()
  await page.locator('select').filter({has:page.getByRole('option',{name:'Choose an existing project'})}).selectOption('project')
  await page.getByLabel('Variant title').fill('Repurpose fixture')
  await page.getByLabel('Verified clip source').selectOption('clip-video')
  await page.getByLabel('I have permission',{exact:false}).check()
  await page.getByRole('button',{name:'Save plan for review'}).click()
  await page.getByRole('status').filter({hasText:'Variant saved for exact review.'}).waitFor()
  if(assetDir)await page.screenshot({path:assetDir+'/repurpose-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/dubbing')
  await page.getByRole('heading',{name:'Multilingual Dubbing'}).waitFor()
  await page.locator('select').filter({has:page.getByRole('option',{name:'Choose an existing project'})}).selectOption('project')
  await page.getByRole('heading',{name:'Save original or translated transcript'}).waitFor()
  if(assetDir)await page.screenshot({path:assetDir+'/dubbing-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/products')
  await page.getByRole('heading',{name:'Product Catalog'}).waitFor()
  await page.getByLabel('SKU',{exact:true}).fill('LOCAL-9')
  await page.getByLabel('Product name').fill('Test product')
  await page.getByLabel('Product description').fill('Synthetic description')
  await page.getByRole('button',{name:'Preview product'}).click()
  await page.getByRole('heading',{name:'Review 1 product records'}).waitFor()
  if(assetDir)await page.screenshot({path:assetDir+'/products-'+viewport.width+'.png',fullPage:true})
  await page.goto(base+'/projects/project/creative/carousel?version=campaign-carousel')
  await page.getByRole('heading',{name:'Carousel Studio'}).waitFor()
  const artwork=page.waitForEvent('download')
  await page.getByRole('button',{name:'Download ZIP'}).click()
  const carousel=await artwork
  assert.match(carousel.suggestedFilename(),/\.zip$/)
  if(assetDir)await carousel.saveAs(assetDir+'/carousel-browser-'+viewport.width+'.zip')
  await page.goto(base+'/projects/project/timeline')
  await page.getByRole('heading',{name:'Timeline Editor'}).waitFor()
  await page.goto(base+'/billing')
  await page.getByRole('heading',{name:'Billing and credits'}).waitFor()
  await page.goto(base+'/admin')
  await page.getByText('Platform administration access denied.').waitFor()
  assert.equal(adminDataRequests,0)
  assert.deepEqual(errors,[])
  await page.close()
 }
 console.log('Browser fixture passed at desktop, tablet and mobile sizes. Axe reported zero configured-rule violations on sign-in, projects, Series Manager, Virtual Vault and episode production.')
} finally {
 await browser?.close()
 dev.kill()
 rmSync(dist,{recursive:true,force:true})
}
