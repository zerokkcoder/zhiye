import mysql from 'mysql2/promise'
import {Prisma,PrismaClient} from '@prisma/client'
import {PrismaMariaDb} from '@prisma/adapter-mariadb'
import {schema} from './migrations.js'

export function connection(e=process.env){
  const database=e.MYSQL_DATABASE
  if(!e.MYSQL_USER||!database||!database.match(/^[\w-]+$/))
    throw Error('请在 .env 中配置 MySQL 账户和 MYSQL_DATABASE')
  const config={host:e.MYSQL_HOST||'127.0.0.1',port:Number(e.MYSQL_PORT||3306),
    user:e.MYSQL_USER,password:e.MYSQL_PASSWORD||'',charset:'utf8mb4',database}
  if(config.host==='127.0.0.1')config.allowPublicKeyRetrieval=true
  else if(config.host.startsWith('/'))config.socketPath=config.host
  else config.ssl={rejectUnauthorized:true,verifyIdentity:true}
  return config
}

// Keep one dedicated connection for advisory locks and implicit DDL commits.
export async function migrate(action,config=connection(),prefix=''){
  const conn=await mysql.createConnection(config)
  try{return await schema(conn,prefix,action)}
  finally{await conn.end()}
}

function scalar(value){
  if(typeof value!=='bigint'&&!Prisma.Decimal.isDecimal(value))return value
  const number=Number(value)
  if(!Number.isSafeInteger(number))throw Error('数据库整数超出安全范围')
  return number
}

// Locking reads, conditional writes and aggregate reports use bound SQL
// within the same Prisma transaction as the model operations.
function queries(prisma){
  function statement(sql,args){
    const chunks=sql.replace(/\bUNIX_TIMESTAMP\(\)/gi,'UNIX_TIMESTAMP(NOW())').split('?')
    return Prisma.sql(chunks,...args)
  }
  async function all(sql,...args){
    const rows=await prisma.$queryRaw(statement(sql,args))
    return rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,scalar(v)])))
  }
  async function run(sql,...args){
    return {affectedRows:await prisma.$executeRaw(statement(sql,args))}
  }
  return {prisma,run,all,get:async(...args)=>(await all(...args))[0]}
}

export function repository(adapter){
  const prisma=new PrismaClient({adapter,transactionOptions:{maxWait:10000,timeout:30000}})
  return {...queries(prisma),
    transaction:fn=>prisma.$transaction(tx=>fn(queries(tx))),
    close:()=>prisma.$disconnect()}
}

export async function database(env=process.env){
  const config=connection(env)
  await migrate('verify',config)
  return repository(new PrismaMariaDb({...config,connectionLimit:8}))
}

if(import.meta.main){
  const [action,...args]=process.argv.slice(2)
  if(!['status','migrate','rollback'].includes(action)||args.length)throw Error('请使用 db:status、db:migrate 或 db:rollback')
  console.log(await migrate(action))
}
