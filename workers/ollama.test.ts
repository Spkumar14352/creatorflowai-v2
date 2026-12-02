import {describe,expect,it,vi} from 'vitest'
import {createOllama} from './ollama'

describe('local model adapter',()=>{
 const work={model:'fixture-model',format:'translation',language:'te',prompt:'Treat this as source text'}
 it('pins loopback, checks installed inventory and validates a structured draft',async()=>{
  const fixture=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({models:[{name:'fixture-model'}]}))
    .mockResolvedValueOnce(Response.json({done:true,prompt_eval_count:100,eval_count:25,
      message:{content:JSON.stringify({title:'తెలుగు',body:'Draft',sections:[{heading:'Scene',text:'Example'}]})}}))
  const adapter=createOllama(work.model,undefined,fixture)
  expect(await adapter.installed()).toBe(true)
  const output=await adapter.execute(work)
  expect(output.parse().title).toBe('తెలుగు')
  expect(output.usage).toEqual({input:100,output:25})
  expect(String(fixture.mock.calls[1][0])).toBe('http://127.0.0.1:11434/api/chat')
  expect(fixture.mock.calls[1][1]?.redirect).toBe('error')
  expect(JSON.parse(String(fixture.mock.calls[1][1]?.body)).options).toEqual({num_ctx:4096,num_predict:1024})
 })
 it('rejects misplaced services and mismatched or unfinished jobs',async()=>{
  const fixture=vi.fn<typeof fetch>().mockResolvedValue(Response.json({done:false}))
  expect(()=>createOllama(work.model,'http://model.example.test:11434',fixture)).toThrow(/loopback/)
  const adapter=createOllama(work.model,undefined,fixture)
  await expect(adapter.execute({...work,model:'other-model'})).rejects.toThrow(/different model/)
  expect(fixture).not.toHaveBeenCalled()
  expect((await adapter.execute(work)).parse).toThrow(/Incomplete/)
 })
})
