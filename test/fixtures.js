import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Secret} from 'otpauth'
import {site} from './http.js'
import {randomBytes,createHash} from 'node:crypto'
import mysql from 'mysql2/promise'
import {PrismaMariaDb} from '@prisma/adapter-mariadb'
import {connection,migrate,repository} from '../server/db.js'

const tables=['refunds','payment_events','payment_checks','checkouts','orders','lessons','courses',
  'admin_grants','admin_totp','admin_events','sessions','codes','schema_migrations']

// Apply the same namespace to Prisma-generated joins and parameterized SQL.
function isolate(driver,prefix){
  const names=new RegExp('\\b('+tables.join('|')+')\\b','g')
  for(const method of ['queryRaw','executeRaw']){
    const send=driver[method].bind(driver)
    driver[method]=q=>send({...q,sql:q.sql.replace(names,prefix+'$1')})
  }
  if(driver.startTransaction){
    const start=driver.startTransaction.bind(driver)
    driver.startTransaction=async level=>isolate(await start(level),prefix)
  }
  return driver
}

export async function database(){
  const config=connection()
  if(!['localhost','127.0.0.1','::1'].includes(config.host)||config.socketPath)
    throw Error('回归仅使用本机 MySQL')
  const prefix='t'+randomBytes(6).toString('hex')+'_'
  await migrate('migrate',config,prefix)
  const adapter=new PrismaMariaDb({...config,connectionLimit:8})
  const connect=adapter.connect.bind(adapter)
  adapter.connect=async()=>isolate(await connect(),prefix)
  const db=repository(adapter)
  return {...db,async close(){
    await db.close()
    const conn=await mysql.createConnection(config)
    try{for(const table of tables)await conn.query('DROP TABLE ??',[prefix+table])}
    finally{await conn.end()}
  }}
}

const hash=value=>createHash('sha256').update(value).digest('hex')

// Only tests create sessions directly. HTTP uses the normal cookie and grant checks.
export function fixtures(db,server,origin,pay){
  const email='admin@example.com',secret=new Secret({size:20}).base32
  const dir=mkdtempSync(join(tmpdir(),'shiye-')),file=join(dir,'otp.json')
  writeFileSync(file,JSON.stringify({email,secret}),{mode:0o600})
  const secure=origin.replace('http:','https:')
  const app=site(db,{MAIL_FROM:'sender@example.test',PAYMENT:'off',SUPPORT_EMAIL:'help@example.test',ORIGIN:secure,ADMIN_EMAIL:email,ADMIN_TOTP_FILE:file,
    MONTH_PRICE_FEN:'4900',SMTP_URL:'smtp://localhost',PROXY:'0'},pay??{
    create:async id=>'https://example.org/'+id,query:async()=>({gateway:'not_found'}),
    refund:async()=>true,queryRefund:async()=>'success'
  })
  server.on('request',(req,res)=>{
    if(req.headers.origin===origin)req.headers.origin=secure
    app(req,res)
  })
  server.once('close',()=>rmSync(dir,{recursive:true,force:true}))
  return async address=>{
    const sid=randomBytes(24).toString('hex'),digest=hash(sid)
    await db.run('INSERT INTO sessions VALUES(?,?,UNIX_TIMESTAMP()+86400)',digest,address)
    if(address===email)await db.run('INSERT INTO admin_grants VALUES(?,UNIX_TIMESTAMP()+1800,?)',digest,hash(secret))
    return '__Host-sid='+sid
  }
}
