/* global process */
import {spawnSync} from 'node:child_process'

for (const suite of ['security','publishing','agents','analytics','billing','settings','admin','media','ai','commercial','release','factory']) {
  const result=spawnSync(process.execPath,['supabase/tests/'+suite+'.integration.mjs'],{stdio:'inherit'})
  if(result.error)throw result.error
  if(result.status!==0){process.exitCode=result.status??1;break}
}
