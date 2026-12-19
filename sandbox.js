import {database} from './db.js'
import {submit} from './import.js'
import {site} from './server.js'
import {sandboxPay} from './payment.js'

const db=await database('sandbox')
if(!await db.get('SELECT id FROM courses LIMIT 1')){
  for(const dir of ['english','photo','layout']){
    const id=await submit(db,'examples/'+dir)
    await db.run("UPDATE courses SET status='live' WHERE id=?",id)
  }
}
const ORIGIN='http://127.0.0.1:3211'
site(db,{ORIGIN,DEMO:'1'},sandboxPay(undefined,process.env.SANDBOX_NOTIFY_URL)).listen(3211,'127.0.0.1',()=>console.log(ORIGIN))
