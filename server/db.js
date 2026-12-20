import mysql from 'mysql2/promise'
import {randomBytes} from 'node:crypto'
import {schema} from './migrations.js'

function queries(conn,sql){
  // MySQL 8.0.46 can reuse the first UNIX_TIMESTAMP() comparison value
  // across prepared executions. NOW() forces a fresh statement timestamp.
  async function run(q,...args){
    const statement=sql(q).replace(/\bUNIX_TIMESTAMP\(\)/gi,'UNIX_TIMESTAMP(NOW())')
    return (await conn.execute(statement,args))[0]
  }
  return {run,all:run,get:async(...args)=>(await run(...args))[0]}
}

function connection(mode,e){
  const database=({production:e.MYSQL_DATABASE,demo:e.MYSQL_DEMO_DATABASE,test:e.MYSQL_TEST_DATABASE||e.MYSQL_DEMO_DATABASE,sandbox:e.MYSQL_TEST_DATABASE||e.MYSQL_DEMO_DATABASE})[mode]
  const names=[e.MYSQL_DATABASE,e.MYSQL_DEMO_DATABASE,e.MYSQL_TEST_DATABASE].filter(Boolean).map(n=>n.toLowerCase())
  if(!e.MYSQL_USER||!database||!database.match(/^[\w-]+$/)||new Set(names).size!==names.length)
    throw Error('请在 .env 中配置 MySQL 账户，演示、测试、生产库须独立')
  const config={host:e.MYSQL_HOST||'127.0.0.1',port:Number(e.MYSQL_PORT||3306),
    user:e.MYSQL_USER,password:e.MYSQL_PASSWORD||'',charset:'utf8mb4'}
  if(mode!=='production'&&config.host!=='127.0.0.1')throw Error('演示和测试仅连接本机')
  // Only the local loopback listener may supply its MySQL 8 authentication key.
  if(config.host==='127.0.0.1')config.allowPublicKeyRetrieval=true
  else if(config.host.startsWith('/'))config.socketPath=config.host
  else config.ssl={rejectUnauthorized:true,verifyIdentity:true}
  return {...config,database}
}

export async function database(mode='production',env=process.env){
  const pool=mysql.createPool({...connection(mode,env),connectionLimit:8})
  const prefix=mode==='test'?'t'+randomBytes(6).toString('hex')+'_':mode==='sandbox'?'sandbox_':''
  const sql=q=>prefix?q.replace(/\b(codes|sessions|admin_events|admin_grants|admin_totp|courses|lessons|orders|receipts|checkouts|payment_checks|payment_events|refunds)\b/g,prefix+'$1'):q
  try{
    const conn=await pool.getConnection()
    try{await schema(conn,prefix,mode==='production'?'verify':'migrate')}
    finally{conn.release()}
  }catch(error){await pool.end();throw error}
  return {mode,...queries(pool,sql),
    async transaction(fn){
      const conn=await pool.getConnection()
      try{
        await conn.beginTransaction()
        const result=await fn(queries(conn,sql))
        await conn.commit()
        return result
      }catch(e){await conn.rollback();throw e}
      finally{conn.release()}
    },
    async close(){
      try{
        if(mode==='test')for(const table of ['refunds','payment_events','payment_checks','checkouts','receipts','orders','lessons','courses','admin_grants','admin_totp','admin_events','sessions','codes','schema_migrations'])
          await pool.query('DROP TABLE '+prefix+table)
      }finally{await pool.end()}
    }
  }
}

if(import.meta.main){
  const [action,...args]=process.argv.slice(2)
  if(!['status','migrate','rollback'].includes(action)||args.length)throw Error('请使用 db:status、db:migrate 或 db:rollback')
  const conn=await mysql.createConnection(connection('production',process.env))
  try{console.log(await schema(conn,'',action))}
  finally{await conn.end()}
}
