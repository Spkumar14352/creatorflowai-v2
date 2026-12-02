import {describe,expect,it,vi} from 'vitest'
import {binding,verifyProvider,supported,validAvatar} from '../../../supabase/functions/_shared/provider-settings'
import {nonce,vault} from '../../../supabase/functions/_shared/google-publishing'
import {suggestModel,type Model} from './data'

const fixture:Model={model_id:'one',provider:'openai',model_key:'first',capability:'assistant_text',price_id:'a',
  credits:1,unit:'credit_per_assistant_request',verified_at:'2026-12-02T00:00:00Z',details:{languages:['en','te']}}
describe('Settings and provider boundaries',()=>{
  it('binds ciphertext to workspace, provider and version',async()=>{
    const secure=await vault(nonce())
    const original=binding('workspace-a','openai',1,1)
    const payload=await secure.seal('fictional-key',original)
    expect(payload).not.toContain('fictional-key')
    expect(await secure.open(payload,original)).toBe('fictional-key')
    for(const other of [binding('workspace-b','openai',1,1),binding('workspace-a','replicate',1,1),
      binding('workspace-a','openai',2,1),binding('workspace-a','openai',1,2)]) {
      await expect(secure.open(payload,other)).rejects.toThrow()
    }
  })
  it('uses fixed read-only endpoints, rejects arbitrary providers and reports auth failures',async()=>{
    expect(supported('https://127.0.0.1')).toBe(false)
    expect(supported('constructor')).toBe(false)
    const serve=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({object:'list',data:[]}))
      .mockResolvedValueOnce(new Response(null,{status:401})).mockResolvedValueOnce(new Response(null,{status:403}))
      .mockResolvedValueOnce(new Response(null,{status:429}))
    expect(await verifyProvider('openai','fixture',serve)).toBe('verified_auth')
    expect(await verifyProvider('replicate','fixture',serve)).toBe('authentication_failed')
    expect(await verifyProvider('replicate','fixture',serve)).toBe('restricted')
    expect(await verifyProvider('opencv' as 'openai','fixture',serve)).toBe('temporarily_unavailable')
    expect(serve.mock.calls[0]).toMatchObject(['https://api.openai.com/v1/models',{method:'GET',redirect:'error'}])
    expect(serve.mock.calls[1][0]).toBe('https://api.replicate.com/v1/account')
  })
  it('rejects unsafe images and validates bounded PNG headers',()=>{
    expect(validAvatar('data:image/svg+xml;base64,AAAA')).toBe(false)
    expect(validAvatar('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=')).toBe(true)
  })
  it('returns advisory suggestions only for comparable current offers',()=>{
    const offers=[fixture,{...fixture,model_id:'second',model_key:'second',credits:2},
      {...fixture,model_id:'third',model_key:'third',credits:3}]
    expect(suggestModel(offers,'assistant_text','balanced','te')?.model_id).toBe('second')
    expect(suggestModel(offers,'assistant_text','economy','ta')).toBeNull()
    expect(suggestModel(offers,'assistant_text','local-first')).toBeNull()
    expect(suggestModel([...offers,fixture],'assistant_text','economy')).toBeNull()
  })
})
