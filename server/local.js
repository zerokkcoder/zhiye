import {database} from './db.js'
import {submit} from './import.js'
import {site} from './index.js'
import {sandboxPay} from './payment.js'
import {startRecovery} from './recovery.js'

const mode=process.argv[2]
if(!['demo','sandbox'].includes(mode))throw Error('请选择 demo 或 sandbox')
const sandbox=mode==='sandbox'
const db=await database(mode)
if(!await db.get('SELECT id FROM courses LIMIT 1')){
  for(const dir of ['english','photo','layout']){
    const id=await submit(db,'examples/'+dir)
    await db.run("UPDATE courses SET status='live' WHERE id=?",id)
  }
  if(!sandbox)await submit(db,'examples/layout')
}
const port=sandbox?3211:3210
const ORIGIN='http://127.0.0.1:'+port
const pay=sandbox?sandboxPay(undefined,process.env.SANDBOX_NOTIFY_URL):null
const server=site(db,{ORIGIN,DEMO:'1',SUPPORT_EMAIL:process.env.SUPPORT_EMAIL},pay)
  .listen(port,'127.0.0.1',()=>console.log(ORIGIN))
startRecovery(server,db,pay,process.env)
