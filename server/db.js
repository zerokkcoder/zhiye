import mysql from 'mysql2/promise'
import {readFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'

function queries(conn,sql){
  async function run(q,...args){return (await conn.execute(sql(q),args))[0]}
  return {run,all:run,get:async(...args)=>(await run(...args))[0]}
}

export async function database(mode='production'){
  const e=process.env
  const database=({production:e.MYSQL_DATABASE,demo:e.MYSQL_DEMO_DATABASE,test:e.MYSQL_TEST_DATABASE||e.MYSQL_DEMO_DATABASE,sandbox:e.MYSQL_TEST_DATABASE||e.MYSQL_DEMO_DATABASE})[mode]
  const names=[e.MYSQL_DATABASE,e.MYSQL_DEMO_DATABASE,e.MYSQL_TEST_DATABASE].filter(Boolean).map(n=>n.toLowerCase())
  if(!e.MYSQL_USER||!database||!database.match(/^[\w-]+$/)||new Set(names).size!==names.length)
    throw Error('请在 .env 中配置 MySQL 账户，演示、测试、生产库须独立')
  const config={host:e.MYSQL_HOST||'127.0.0.1',port:Number(e.MYSQL_PORT||3306),
    user:e.MYSQL_USER,password:e.MYSQL_PASSWORD||'',charset:'utf8mb4'}
  if(mode!=='production'&&config.host!=='127.0.0.1')throw Error('演示和测试仅连接本机')
  const pool=mysql.createPool({...config,database,connectionLimit:8})
  const prefix=mode==='test'?'t'+randomBytes(6).toString('hex')+'_':mode==='sandbox'?'sandbox_':''
  const sql=q=>prefix?q.replace(/\b(codes|sessions|admin_events|admin_grants|admin_totp|courses|lessons|orders|receipts|checkouts|payment_checks|payment_events|refunds)\b/g,prefix+'$1'):q
  try{
    for(const q of readFileSync(new URL('./schema.sql',import.meta.url),'utf8').split(';')){
      if(q.trim()) await pool.query(sql(q))
    }
    if(prefix)await pool.query(sql(`CREATE TABLE IF NOT EXISTS receipts(
      order_id CHAR(32) NOT NULL, trade_status VARCHAR(32) NOT NULL,
      received BIGINT NOT NULL, first_credit TINYINT NOT NULL, deliveries INT DEFAULT 1,
      PRIMARY KEY(order_id,trade_status), FOREIGN KEY(order_id) REFERENCES orders(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`))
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
        if(mode==='test')for(const table of ['refunds','payment_events','payment_checks','checkouts','receipts','orders','lessons','courses','admin_grants','admin_totp','admin_events','sessions','codes'])
          await pool.query('DROP TABLE '+prefix+table)
      }finally{await pool.end()}
    }
  }
}
