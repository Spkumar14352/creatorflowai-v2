import { expect, test } from 'vitest'
import { productRows } from './import'

test('reads bounded CSV with quoted commas, doubled quotes, and line breaks',()=>{
  expect(productRows('sku,name,type,description,expectedRevision\r\nABC,"A, B",digital,"First ""line""\nsecond",0','csv')).toEqual([
    {sku:'ABC',name:'A, B',type:'digital',description:'First "line"\nsecond',expectedRevision:0},
  ])
})

test('rejects unknown CSV fields, oversized imports and malformed records',()=>{
  expect(()=>productRows('sku,name,type,description,expectedRevision,cost\nA,A,digital,Demo,0,22','csv')).toThrow()
  expect(()=>productRows('sku,name,type,description,expectedRevision\nA,A,digital,"Demo,0','csv')).toThrow()
  expect(()=>productRows(' '.repeat(65537),'json')).toThrow()
})
