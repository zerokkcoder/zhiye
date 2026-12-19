import {database} from './db.js'
import {submit} from './import.js'
import {site} from './server.js'
const db=await database('demo')
if(!await db.get('SELECT id FROM courses LIMIT 1')){
  for(const dir of ['english','photo','layout']){
    const id=await submit(db,'examples/'+dir)
    await db.run("UPDATE courses SET status='live' WHERE id=?",id)
  }
  await submit(db,'examples/layout')
}
const ORIGIN='http://127.0.0.1:3210'
site(db,{ORIGIN,DEMO:'1'}).listen(3210,'127.0.0.1',()=>console.log(ORIGIN))
