import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import mysql from 'mysql2/promise'
import {database} from '../server/db.js'
import {schema} from '../server/migrations.js'
import {expiry} from '../server/payment.js'

// Run only on a dedicated, disposable local MySQL 8 instance.
const {MYSQL_HOST:host,MYSQL_PORT:port,MYSQL_PASSWORD:password,MYSQL_BIN:bin}=process.env
assert.ok(host==='127.0.0.1'&&port==='33386'&&bin&&password&&process.argv[2]==='--disposable')
const config={host,port:Number(port),user:'root',password,
  serverPublicKey:readFileSync(process.env.MYSQL_SERVER_PUBLIC_KEY)}
const root=await mysql.createConnection(config)
const name='ops'+randomBytes(6).toString('hex'),copy=name+'copy'
const sql=file=>readFileSync(new URL('../server/'+file+'.sql',import.meta.url),'utf8').split(';').filter(q=>q.trim())
const cleanup=[]
async function account(user){
  const secret=randomBytes(24).toString('hex')+'!Ab3'
  try{await root.query("CREATE USER ?@'localhost' IDENTIFIED BY ?",[user,secret])}
  catch(e){throw Error('创建测试账户失败 '+e.code)}
  cleanup.unshift(()=>root.query("DROP USER ?@'localhost'",[user]))
  return secret
}
function client(tool,args,input){
  return execFileSync(join(bin,tool),['--no-defaults','--host='+host,'--port='+port,'--user=root',
    '--ssl-mode=REQUIRED','--default-character-set=utf8mb4',...args],
    {input,windowsHide:true,env:{...process.env,MYSQL_PWD:password}})
}
try{
  const [[server]]=await root.query('SELECT VERSION() AS v,@@port AS port')
  assert.match(server.v,/^8\.0\./)
  assert.equal(server.port,Number(port))
  for(const db of [name,copy]){
    await root.query('CREATE DATABASE '+db+' CHARACTER SET utf8mb4')
    cleanup.unshift(()=>root.query('DROP DATABASE '+db))
  }
  await root.query('USE '+name)
  const operation=action=>schema(root,'',action)
  assert.equal((await operation('status')).version,0)
  await assert.rejects(operation('verify'),/尚未升级/)
  for(const ddl of sql('schema')){
    if(!ddl.includes('payment_checks('))await root.query(ddl+' COLLATE=utf8mb4_general_ci')
  }
  await root.query("INSERT INTO courses(slug,title,category,intro,price,art,status) VALUES('book','中文📚','入门','简介',1900,1,'live')")
  await root.query("INSERT INTO lessons VALUES(1,1,'章节','正文')")
  await root.query(`INSERT INTO orders VALUES
    ('a','a@example.test',1,1900,'paid',10,11,'one'),
    ('b','a@example.test',NULL,4900,'paid',20,21,'two'),
    ('c','a@example.test',NULL,4900,'refunded',30,31,'three')`)
  await root.query("INSERT INTO refunds(id,order_id,state,reason,amount,created,updated) VALUES('r','c','success','退款',4900,32,33)")
  await root.query("INSERT INTO payment_events(occurred,order_id,source,outcome) VALUES(11,'a','notify','credited')")
  async function snapshot(){
    const rows=[]
    for(const table of ['courses','lessons','orders','refunds','payment_events'])
      rows.push((await root.query('SELECT * FROM '+table+' ORDER BY 1'))[0])
    return rows
  }
  const before=await snapshot()
  const user=name+'ddl',secret=await account(user)
  await root.query("GRANT SELECT,CREATE,ALTER,INDEX,REFERENCES,INSERT,DELETE ON "+name+".* TO ?@'localhost'",[user])
  const ddl=await mysql.createConnection({...config,user,password:secret,database:name})
  try{
    const migrate=()=>schema(ddl,'','migrate')
    await Promise.all([migrate(),operation('migrate')])
    assert.ok((await migrate()).ready)
    assert.equal((await schema(ddl,'','rollback')).version,1)
    await assert.rejects(operation('rollback'),/禁止删除/)
    assert.deepEqual(await snapshot(),before)
    await migrate()
    await root.query('ALTER TABLE orders DROP INDEX ops01_recent')
    await assert.rejects(operation('verify'),/缺失订单索引/)
    await root.query('ALTER TABLE orders ADD INDEX ops01_recent(paid)')
    await assert.rejects(migrate(),/索引定义不符/)
    await root.query('ALTER TABLE orders DROP INDEX ops01_recent')
    await migrate()
    await root.query('INSERT INTO schema_migrations(version) VALUES(3)')
    await assert.rejects(migrate(),/高于应用/)
    await root.query('DELETE FROM schema_migrations WHERE version=3')
  }finally{await ddl.end()}
  assert.ok((await operation('status')).ready)
  assert.deepEqual(await snapshot(),before)
  const app=name+'app',pass=await account(app)
  for(const grant of sql('grants'))await root.query(grant.replaceAll('zhiye_app',app).replaceAll('zhiye.',name+'.'))
  const db=await database('production',{MYSQL_DATABASE:name,MYSQL_HOST:host,MYSQL_PORT:port,
    MYSQL_USER:app,MYSQL_PASSWORD:pass,MYSQL_SERVER_PUBLIC_KEY:process.env.MYSQL_SERVER_PUBLIC_KEY})
  try{
    for(const q of ['CREATE TABLE forbidden(id INT)','DELETE FROM orders WHERE 0','UPDATE schema_migrations SET version=0 WHERE 0','DELETE FROM payment_events WHERE 0'])
      await assert.rejects(db.run(q),{code:'ER_TABLEACCESS_DENIED_ERROR'})
    await db.run("INSERT INTO sessions VALUES('s','a@example.test',100)")
    const valid=()=>db.get('SELECT email FROM sessions WHERE expires>UNIX_TIMESTAMP()')
    await db.transaction(async tx=>{
      await tx.run('SET timestamp=99')
      assert.ok(await tx.get('SELECT email FROM sessions WHERE expires>UNIX_TIMESTAMP()'))
      await tx.run('SET timestamp=100')
      assert.equal(await tx.get('SELECT email FROM sessions WHERE expires>UNIX_TIMESTAMP()'),undefined)
      await tx.run('SET timestamp=0')
    })
    assert.equal(await valid(),undefined)
    await db.run('DELETE FROM sessions')
  }finally{await db.close()}
  const backup=client('mysqldump',['--single-transaction','--quick','--no-tablespaces','--skip-triggers',
    '--skip-add-drop-table','--skip-add-locks','--skip-disable-keys','--set-gtid-purged=OFF','--column-statistics=0',name])
  client('mysql',[copy],backup)
  await root.query('USE '+copy)
  assert.ok((await operation('verify')).ready)
  assert.deepEqual(await snapshot(),before)
  assert.deepEqual((await root.query("SELECT slug FROM orders JOIN courses ON courses.id=orders.course WHERE email='a@example.test' AND state='paid'"))[0],[{slug:'book'}])
  assert.equal(await expiry({all:async(q,email)=>(await root.execute(q,[email]))[0]},'a@example.test'),21+30*86400)
  console.log(server.v,'迁移、回退、权限、过期边界及备份恢复通过')
}finally{
  try{for(const dispose of cleanup)await dispose()}finally{await root.end()}
}
