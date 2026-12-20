import next from 'next'
import {configure} from '../server/runtime.js'

let frontend
const key=Symbol.for('shiye.runtime')
export function site(db,env,pay){
  const services={...configure(env,pay),db}
  globalThis[key]=Promise.resolve(services)
  if(!frontend){
    const app=next({dev:false})
    frontend=app.prepare().then(()=>app)
  }
  return async(req,res)=>{
    const handler=(await frontend).getRequestHandler()
    await handler(req,res)
  }
}

export async function closeRenderer(){
  if(frontend)await (await frontend).close()
  delete globalThis[key]
}
