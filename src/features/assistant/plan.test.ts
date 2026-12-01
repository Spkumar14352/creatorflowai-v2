import { expect, it } from 'vitest'
import { destinationLink, validatePlan } from './plan'

it('validates and allowlists a structured response with multilingual content', () => {
  expect(validatePlan({title:'నగర చరిత్ర',body:'Draft',sections:[{heading:'Opening',text:'A scene'}],action:'publish'}))
    .toEqual({title:'నగర చరిత్ర',body:'Draft',sections:[{heading:'Opening',text:'A scene'}]})
  expect(()=>validatePlan({title:'Draft',body:'',sections:[{heading:1,text:'A scene'}]})).toThrow()
  expect(()=>validatePlan({title:'  ',body:'Draft',sections:[]})).toThrow()
})

it('pins links to the exact project versions without writing to the canonical storyboard', () => {
  expect(destinationLink('documentary','p','v')).toBe('/projects/p/storyboard?version=v')
  expect(destinationLink('seo','p','v')).toBe('/projects/p/research?version=v')
  expect(destinationLink('planner',null,'v')).toBe('/planner?item=v')
  expect(()=>destinationLink('image',null,'v')).toThrow()
})
