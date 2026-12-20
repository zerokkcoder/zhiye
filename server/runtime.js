import {randomBytes,createHash} from 'node:crypto'
import {adminFactor} from './admin.js'
import {settings} from './config.js'
import {database} from './db.js'
import {alipay} from './payment.js'
import {startRecovery} from './recovery.js'

export const hash=s=>createHash('sha256').update(s).digest('hex')
export const token=()=>randomBytes(24).toString('hex')
export const now=()=>Math.floor(Date.now()/1000)

export function configure(env,pay=alipay(env)){
  const config=settings(env)
  const otp=adminFactor(env)
  const factor=otp?hash(otp.secret.base32):null
  const buckets=new Map()
  function allowed(action,key,max){
    const time=Date.now()
    for(const [id,bucket] of buckets){
      if(bucket.until>time)break
      buckets.delete(id)
    }
    const id=action+':'+key
    if(!buckets.has(id)){
      if(buckets.size>=50000)return false
      buckets.set(id,{count:0,until:time+600000})
    }
    return ++buckets.get(id).count<=max
  }
  return {...config,env,pay,otp,factor,allowed}
}

async function initialize(){
  const config=configure(process.env)
  const db=await database()
  startRecovery(db,config.pay,config.env)
  return {...config,db}
}

// Next compiles instrumentation and individual routes separately.
const key=Symbol.for('shiye.runtime')
export function runtime(){
  return globalThis[key]??=initialize()
}
