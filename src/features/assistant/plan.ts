export const tasks = { ideas:'Content ideas', research:'Research report', script:'Scriptwriting', documentary:'Documentary outline',
  scenes:'Cinematic scenes and storyboard', image:'Image prompt', video:'Video prompt', thumbnail:'Thumbnail concept',
  carousel:'Carousel slides', narration:'Narration script', seo:'SEO package', plan:'Production plan', repurpose:'Repurposing' }

export type Plan = { title:string; body:string; sections:{ heading:string; text:string }[]; language?:string; format?:string }
export const emptyPlan: Plan = { title:'',body:'',sections:[] }

export function validatePlan(value:unknown): Plan {
  if (!value || typeof value !== 'object') throw new Error('Invalid structured draft')
  const plan = value as Partial<Plan>
  if (typeof plan.title !== 'string' || !plan.title.trim() || plan.title.length > 160
      || typeof plan.body !== 'string' || plan.body.length > 9000 || !Array.isArray(plan.sections) || plan.sections.length > 20
      || plan.sections.some((section) => !section || typeof section.heading !== 'string' || section.heading.length > 160
        || typeof section.text !== 'string' || section.text.length > 2000)) throw new Error('Invalid structured draft')
  return { title:plan.title,body:plan.body,sections:plan.sections.map(({heading,text})=>({heading,text})) }
}

export const handoffLabels = { video:'AI Video Studio', documentary:'Documentary Studio', storyboard:'Storyboard',
  image:'Image Studio', thumbnail:'Thumbnail Studio', carousel:'Carousel Studio', audio:'Voiceover & Audio',
  planner:'Content Planner', seo:'Project SEO' }
export type Target = keyof typeof handoffLabels

export function destinationLink(target:Target,projectId:string|null,destination:string) {
  if (target==='planner') return '/planner?item='+encodeURIComponent(destination)
  if (!projectId) throw new Error('Link a project before opening this destination.')
  const scoped='/projects/'+encodeURIComponent(projectId)
  const version='?version='+encodeURIComponent(destination)
  if (target==='seo') return scoped+'/research'+version
  if (target==='video'||target==='documentary'||target==='storyboard') return scoped+'/storyboard'+version
  return scoped+'/creative/'+target+version
}
