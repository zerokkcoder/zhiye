import './local.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {database,fixtures} from './fixtures.js'
import {site,closeRenderer} from './http.js'
import {createCourse} from '../studio/create.js'
import {checkCourse,submit} from '../server/import.js'
import {alipay,notify,expiry,refundGateway,closeTrade,refreshOrder} from '../server/payment.js'
import {once} from 'node:events'
import {createServer,request} from 'node:http'
import {Socket} from 'node:net'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {backfillChecks,recoverOrders,startRecovery} from '../server/recovery.js'
import {readBill,compare,csv} from '../components/billing.js'
import {SMTPServer} from 'smtp-server'
import {Secret,TOTP} from 'otpauth'
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,unlinkSync,rmdirSync,rmSync,symlinkSync,linkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {prepareLesson} from '../server/lesson.js'

import {configure} from '../server/runtime.js'
import {versions} from '../server/versions.js'
import {clientIP} from '../server/http.js'

test.after(closeRenderer)

test('OPS-02 拒绝错误域名、回调、支付开关和不可信代理',()=>{
 const env={ORIGIN:'https://courses.shiye.cn',ADMIN_EMAIL:'user@example.test',MAIL_FROM:'from@example.test',SMTP_URL:'smtp://localhost',PROXY:'1'}
 for(const bad of [{PROXY:'2'},{PROXY:'true'},{PAYMENT:'enabled'},{PAYMENT_RECOVERY:'yes'},
   {ORIGIN:env.ORIGIN+'/'},{ORIGIN:'http://courses.shiye.cn'},{ORIGIN:'https://x@courses.shiye.cn'},
   {ALIPAY_NOTIFY_URL:env.ORIGIN+'/login'},{ALIPAY_NOTIFY_URL:'https://evil.test/alipay/notify'},
   {PAYMENT:'alipay'},{HOST:'0.0.0.0'},{PORT:'65536'}])assert.throws(()=>configure({...env,...bad}))
 const config=configure(env)
 const headers={host:config.host,'x-forwarded-for':'192.0.2.7','x-forwarded-proto':'https'}
 const check=(overrides,remoteAddress='127.0.0.1')=>clientIP({headers:{...headers,...overrides},socket:{remoteAddress}},config)
 assert.equal(check({}),'192.0.2.7')
 assert.throws(()=>check({},'192.0.2.1'))
 for(const bad of [{host:'evil.test'},{'x-forwarded-host':'evil.test'},{'x-forwarded-proto':'http'},
   {'x-forwarded-for':'192.0.2.7, 127.0.0.1'}])assert.throws(()=>check(bad))
})

test('OPS-02 通知独立验签，浏览器操作要求同源和对应权限',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const base='http://127.0.0.1:'+server.address().port
 let verified=0
 const session=fixtures(db,server,base,{verify:body=>{verified++;return body.sign==='valid'}})
 const cookie=await session('student@example.com')
 const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers,body:new URLSearchParams(data),redirect:'manual'})
 for(const url of ['/logout','/api/logout','/login','/admin/verify','/review/1','/api/review/1'])
   assert.equal((await post(url,{},{cookie,origin:'https://other.test'})).status,403,url)
 assert.equal((await post('/api/review/1',{},{cookie,origin:base})).status,403)
 const url='/alipay/notify'
 const body={sign:'valid',out_trade_no:'ops',trade_no:'tx-ops',total_amount:'19.00',trade_status:'TRADE_SUCCESS'}
 await db.run("INSERT INTO orders(id,email,amount,created) VALUES('ops','student@example.com',1900,UNIX_TIMESTAMP())")
 assert.equal(await (await post('/api'+url,body)).text(),'failure')
 assert.equal(await (await post(url,'sign=valid&sign=invalid')).text(),'failure')
 assert.equal(verified,0)
 assert.equal(await (await post(url,{...body,sign:'bad'},{cookie})).text(),'failure')
 assert.equal(verified,1)
 assert.equal(await (await post(url,body)).text(),'success')
 assert.equal((await db.get("SELECT state FROM orders WHERE id='ops'")).state,'paid')
})

test('REL-01 回归进程禁止外部 TCP 连接',()=>{
 for(const host of ['external.invalid','192.0.2.1']){
   const socket=new Socket()
   try{assert.throws(()=>socket.connect({host,port:443}),/仅允许回环/)}
   finally{socket.destroy()}
 }
})

test('REL-01 使用隔离表检查 Next.js 入口及敏感配置隔离',async t=>{
 const db=await database()
 t.after(()=>db.close())
 const origin='https://shiye.example.test'
 const env={ORIGIN:origin,PROXY:'1',PAYMENT:'off',ADMIN_EMAIL:'owner@example.test',
   MAIL_FROM:'mail@example.test',SMTP_URL:'smtp://127.0.0.1:1',
   ALIPAY_PRIVATE_KEY:'unused-test-key',MYSQL_PASSWORD:'unused-test-password'}
 const app=site(db,env)
 const server=createServer(app).listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 const visit=(path,method='GET')=>new Promise((resolve,reject)=>{
   request({host:'127.0.0.1',port:server.address().port,path,method,
     headers:{host:new URL(origin).host,origin,'x-forwarded-proto':'https','x-forwarded-for':'127.0.0.1'}},res=>{
       let html=''
       res.setEncoding('utf8')
       res.on('data',chunk=>html+=chunk)
       res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,html}))
     }).on('error',reject).end()
 })
 for(const path of ['/','/login','/terms']){
   const page=await visit(path)
   assert.equal(page.status,200,path)
   assert.ok(page.html.includes('__NEXT_DATA__'))
   assert.ok(page.headers['cache-control'].includes('no-store'))
   for(const key of ['ALIPAY_PRIVATE_KEY','SMTP_URL','MYSQL_PASSWORD']){
     const value=env[key]
     if(value?.length>=6)assert.ok(!page.html.includes(value),key)
   }
 }
 assert.equal((await visit('/admin')).status,302)
 assert.equal((await visit('/simulate/disabled','POST')).status,404)
 assert.equal((await visit('/.env')).status,404)
})

test('正式当面付从环境变量读取密钥并拒绝应用公钥和错误配置',async()=>{
 const app=generateKeyPairSync('rsa',{modulusLength:2048})
 const gateway=generateKeyPairSync('rsa',{modulusLength:2048})
 const encode=(key,type)=>key.export({format:'der',type}).toString('base64')
 const env={PAYMENT:'alipay',ORIGIN:'https://courses.shiye.cn',ALIPAY_APP_ID:'1234567890123456',
   ALIPAY_SELLER_ID:'2088000000000000',ALIPAY_PRIVATE_KEY:encode(app.privateKey,'pkcs8'),
   ALIPAY_PUBLIC_KEY:encode(gateway.publicKey,'spki')}
 assert.equal(alipay({PAYMENT:'off'}),null)
 for(const host of ['127.0.0.1','localhost','courses.example.com','site.test'])
   assert.throws(()=>alipay({...env,ORIGIN:'https://'+host}),/域名/)
 for(const key of ['ALIPAY_PRIVATE_KEY','ALIPAY_PUBLIC_KEY']){
   for(const value of ['',undefined,'/tmp/key.pem'])assert.throws(()=>alipay({...env,[key]:value}),/Base64/)
 }
 assert.throws(()=>alipay({...env,ALIPAY_PUBLIC_KEY:encode(app.publicKey,'spki')}),/应用公钥/)
 const fields={app_id:env.ALIPAY_APP_ID,seller_id:env.ALIPAY_SELLER_ID}
 const content='app_id='+fields.app_id+'&seller_id='+fields.seller_id
 const signature=sign('RSA-SHA256',Buffer.from(content),gateway.privateKey).toString('base64')
 const signed={...fields,sign_type:'RSA2',sign:signature}
 assert.ok(alipay(env).verify(signed))
 assert.equal(alipay({...env,ALIPAY_SELLER_ID:'2088111111111111'}).verify(signed),false)
 assert.throws(()=>alipay({...env,ALIPAY_SELLER_ID:env.ALIPAY_APP_ID}),/PID/)
 const pay=alipay({...env,ALIPAY_SELLER_ID:undefined})
 assert.ok(pay.verify(signed))
 const data={...fields,out_trade_no:'order1',trade_no:'tx1',total_amount:'19.00',trade_status:'TRADE_SUCCESS'}
 const raw=Object.keys(data).sort().map(k=>k+'='+data[k]).join('&')
 const body={...data,sign_type:'RSA2',sign:sign('RSA-SHA256',Buffer.from(raw),gateway.privateKey).toString('base64')}
 let queries=0,credits=0
 const db={run:async()=>{},transaction:fn=>fn({
   get:async()=>({id:'order1',amount:1900,state:credits?'paid':'pending'}),
   run:async sql=>{if(sql.includes("SET state='paid'"))credits++}
 })}
 pay.query=async()=>{queries++;return data}
 assert.equal(await notify(db,pay,{...body,sign:'bad'}),false)
 assert.equal(queries,0)
 for(const mismatch of [{out_trade_no:'other'},{trade_no:'other'},{total_amount:'1.00'},{trade_status:'WAIT_BUYER_PAY'}]){
   pay.query=async()=>({...data,...mismatch})
   assert.equal(await notify(db,pay,body),false)
 }
 pay.query=async()=>({gateway:'error'})
 assert.equal(await notify(db,pay,body),false)
 assert.equal(credits,0)
 pay.query=async()=>({...data,total_amount:'19.0'})
 assert.ok(await notify(db,pay,body))
 assert.equal(credits,1)
})

test('ADM-01 订单检索权限、脱敏、筛选、分页及退款后的月卡区间',async t=>{
 const db=await database()
 t.after(()=>db.close())
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 const origin='http://127.0.0.1:'+server.address().port
 const session=fixtures(db,server,origin)
 const admin=await session('admin@example.com')
 const email='private-buyer@example.test',student=await session(email)
 const lookup=(fields={},cookie=admin,source=origin)=>fetch(origin+'/api/admin/orders',{
   method:'POST',headers:{cookie,origin:source},body:new URLSearchParams(fields),redirect:'manual'})
 const find=async fields=>{
   const response=await lookup(fields)
   assert.equal(response.status,200)
   const text=await response.text()
   assert.ok(!text.includes(email)&&!text.includes('provider-9876543210'))
   return JSON.parse(text)
 }
 for(const cookie of ['',student]){
   assert.equal((await fetch(origin+'/admin/orders',{headers:{cookie},redirect:'manual'})).status,302)
   assert.equal((await lookup({},cookie)).status,403)
 }
 assert.equal((await lookup({},admin,'https://other.test')).status,403)
 for(const input of [{state:'invalid'},{from:'2026-02-30'},{page:'-1'},{email:'bad'},
   {from:'2026-02-02',to:'2026-02-01'},{number:'%'}])assert.equal((await lookup(input)).status,400)
 assert.equal((await find({})).total,0)
 const day='2026-02-01',start=Date.parse(day+'T00:00:00+08:00')/1000
 const original=await submit(db,'examples/layout')
 const current=await submit(db,'examples/layout',original)
 await db.run("UPDATE courses SET status=IF(id=?,'live','offline')",current)
 await db.run(`INSERT INTO orders(id,email,course,amount,state,created,paid,provider_id)
   VALUES('first',?,?,3900,'paid',?,?, 'provider-9876543210')`,email,original,start,start+20)
 await db.run(`INSERT INTO payment_events(order_id,occurred,payment_time,source,outcome)
   VALUES('first',?,?,'notify','credited')`,start+20,start+5)
 await db.run(`INSERT INTO refunds(id,order_id,amount,state,reason,created,updated)
   VALUES('partial','first',900,'success','退差价',?,?)`,start+50,start+50)
 await db.run(`INSERT INTO orders(id,email,amount,state,created,paid) VALUES
   ('a',?,4900,'paid',?,?),('b',?,4900,'paid',?,?),('c',?,4900,'closed',?,?)`,
   email,start-1,start,email,start+86399,start+86400,email,start+86400,start+86401)
 const filter={email:email.toUpperCase(),from:day,to:day}
 const result=await find(filter)
 assert.deepEqual(result.items.map(o=>o.id),['b','first'])
 const row=(await find({...filter,number:'provider-9876543210',state:'partial'})).items[0]
 assert.equal(row.email,'p***@example.test')
 assert.equal(row.trade,'****3210')
 assert.equal(row.course,original)
 assert.equal(row.liveId,current)
 assert.equal(row.returned,900)
 assert.equal(row.paymentTime,start+5)
 assert.equal(row.paid,start+20)
 assert.equal((await find({number:'first',state:'paid'})).total,1)
 assert.equal((await find({number:'first',state:'refunded'})).total,0)
 assert.equal((await find({state:'refunded'})).items[0].id,'c')
 const month=30*86400
 assert.equal(result.items[0].period.start,start+month)
 assert.equal(result.items[0].period.until,await expiry(db,email))
 await db.run("UPDATE orders SET state='refunded' WHERE id='a'")
 const card=(await find({number:'b'})).items[0]
 assert.equal(card.period.start,start+86400)
 assert.equal(card.period.until,await expiry(db,email))
 assert.equal((await find({number:'a'})).items[0].period,null)
 for(const path of ['/admin','/admin/orders']){
   const html=await (await fetch(origin+path,{headers:{cookie:admin}})).text()
   assert.ok(html.includes('p***@example.test'))
   assert.ok(!html.includes(email)&&!html.includes('provider-9876543210'))
 }
 await db.prisma.order.createMany({data:Array.from({length:105},(_,i)=>({
   id:'old'+String(i).padStart(3,'0'),email,amount:4900,state:'pending',created:BigInt(start-86400)
 }))})
 const ids=[]
 for(let page=1;page<=6;page++){
   const r=await find({state:'expired',page})
   assert.equal(r.total,105)
   assert.equal(r.pages,6)
   assert.equal(r.items.length,page===6?5:20)
   ids.push(...r.items.map(o=>o.id))
 }
 assert.equal(new Set(ids).size,105)
 assert.equal(ids[104],'old000')
 assert.equal((await find({number:'old000'})).total,1)
 assert.equal((await find({state:'pending'})).total,0)
})

test('EDU-02 同标识修订、课时变更、并发审核、历史意见和恢复',async t=>{
 const db=await database()
 t.after(()=>db.close())
 const original=await submit(db,'examples/layout')
 const other=await submit(db,'examples/photo')
 await assert.rejects(submit(db,'examples/layout'),/已用于/)
 await assert.rejects(submit(db,'examples/layout',other),/已用于/)
 const second=await submit(db,'examples/layout',original)
 const third=await submit(db,'examples/layout',second)
 await assert.rejects(submit(db,'examples/layout',second),/已用于/)
 await db.run("UPDATE courses SET price=1990 WHERE id=?",second)
 await db.run("UPDATE lessons SET html='<p>更新</p>' WHERE course=? AND num=1",second)
 await db.run("DELETE FROM lessons WHERE course=? AND num=2",second)
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 const origin='http://127.0.0.1:'+server.address().port
 const session=fixtures(db,server,origin)
 const cookie=await session('admin@example.com')
 const get=(id,suffix='')=>fetch(origin+'/admin/versions/'+id+suffix,{headers:{cookie}})
 const post=async(id,revision,status='live',reason='课程已核对')=>{
   const r=await fetch(origin+'/review/'+id,{method:'POST',headers:{origin,cookie},
     body:new URLSearchParams({status,revision,reason}),redirect:'manual'})
   return r.status
 }
 const info=id=>versions({db,params:{id:String(id)},query:{}})
 assert.equal(await post(original,'0:0'),302)
 const {revision,changes,base}=await info(second)
 assert.equal(base.id,original)
 assert.deepEqual(changes.map(c=>c.state),['内容变更','移除'])
 assert.equal((await get(second,'?base='+other)).status,400)
 assert.match(await (await get(second)).text(),/内容变更/)
 const responses=await Promise.all([post(second,revision),post(third,revision)])
 assert.deepEqual(responses.toSorted(),[302,409])
 const winner=responses[0]===302?second:third
 const loser=winner===second?third:second
 assert.deepEqual(await db.all("SELECT id FROM courses WHERE status='live'"),[{id:winner}])
 const snapshot=await info(original)
 assert.equal(await post(original,snapshot.revision,'rollback',' '),400)
 assert.equal(await post(original,snapshot.revision,'live'),409)
 assert.equal(await post(original,snapshot.revision,'rollback','恢复稳定版'),302)
 assert.equal(await post(loser,revision),409)
 assert.equal(await post(loser,(await info(loser)).revision,'rejected','补充练习说明'),302)
 const restored=await info(original)
 assert.equal(restored.live.id,original)
 assert.deepEqual(restored.history.map(e=>e.action),['rejected','rollback','offline','live','offline','live'])
 assert.match(await (await get(original)).text(),/补充练习说明/)
 assert.equal(await post(loser,restored.revision,'rollback'),409)
 assert.doesNotMatch(await (await fetch(origin+'/course/'+original)).text(),/补充练习说明|恢复稳定版/)
})

test('EDU-01 创建独立课程，预检与提交共用规则，审核后首节可试听',async t=>{
 const slug='edu-'+crypto.randomUUID()
 for(const name of ['../escape','admin','nul','BAD'])assert.throws(()=>createCourse(name))
 const dir=createCourse(slug)
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'course.json')
 const c=JSON.parse(readFileSync(file,'utf8'))
 assert.equal(c.slug,slug)
 assert.throws(()=>checkCourse(dir),/course.json.*title/)
 writeFileSync(file,'{')
 assert.throws(()=>checkCourse(dir),/JSON 格式错误/)
 Object.assign(c,{title:'金额换算',intro:'为课程定价',category:'应用'})
 const save=()=>writeFileSync(file,JSON.stringify(c))
 save()
 assert.throws(()=>createCourse(slug),/未覆盖/)
 assert.throws(()=>checkCourse(dir),/priceFen/)
 c.priceFen=3990
 save()
 assert.throws(()=>checkCourse(dir),/lessons.0.*title/)
 c.lessons[0].title='认识分'
 c.lessons[1].title='换算'
 save()
 assert.throws(()=>checkCourse(dir),/第 1 节.*0001-start.html.*文件不存在/)
 const lesson=readFileSync(join(dir,'reference/lesson.html'),'utf8')
 const first=join(dir,'lessons',c.lessons[0].file)
 writeFileSync(first,lesson.replace('check.js','missing.js'))
 assert.throws(()=>checkCourse(dir),/assets.*missing.js.*不存在/)
 writeFileSync(first,lesson)
 const second=join(dir,'lessons',c.lessons[1].file)
 writeFileSync(second,'<script>fetch("/")</script>')
 const db=await database()
 t.after(()=>db.close())
 assert.throws(()=>checkCourse(dir),/第 2 节.*网络/)
 await assert.rejects(submit(db,dir),/第 2 节.*网络/)
 assert.equal(await db.prisma.course.count(),0)
 writeFileSync(second,'<p>独立换算</p>')
 writeFileSync(join(dir,'learning-records','0001-private.md'),'私有笔记')
 const course=checkCourse(dir)
 assert.equal(course.price,3990)
 assert.match(course.lessons[0].html,/data-feedback/)
 assert.doesNotMatch(JSON.stringify(course),/私有笔记|\.\.\/assets/)
 const id=await submit(db,dir)
 assert.equal((await db.get('SELECT status FROM courses WHERE id=?',id)).status,'pending')
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 const origin='http://127.0.0.1:'+server.address().port
 const session=fixtures(db,server,origin)
 const cookie=await session('admin@example.com')
 const url=origin+'/content/'+id
 assert.equal((await fetch(url+'/1')).status,404)
 assert.equal((await fetch(origin+'/review/'+id,{method:'POST',headers:{origin,cookie},
   body:new URLSearchParams({status:'live',reason:'',revision:'0:0'}),redirect:'manual'})).status,302)
 assert.match(await (await fetch(url+'/1')).text(),/3990 分/)
 assert.equal((await fetch(url+'/2')).status,403)
})

test('SEC-03 限制课件目录、链接文件、类型、字节总量与外部依赖',async t=>{
 mkdirSync('private',{recursive:true})
 const root=mkdtempSync(join(process.cwd(),'private','test-course-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const dir=join(root,'package')
 mkdirSync(join(dir,'lessons'),{recursive:true})
 const write=(name,value)=>writeFileSync(join(dir,name),value)
 const manifest=(files=['0001-a.html','0002-b.html'])=>write('course.json',JSON.stringify({
   slug:'fixture',title:'示例',intro:'测试',category:'测试',art:1,priceFen:100,
   lessons:files.map(file=>({file,title:'标题'}))
 }))
 const db=await database()
 t.after(()=>db.close())
 await assert.rejects(submit(db,'studio'),/目录/)
 await assert.rejects(submit(db,'examples/layout/../photo'),/目录/)
 manifest()
 write('lessons/0001-a.html','<p>第一课</p>')
 write('lessons/0002-b.html','<p>第二课</p>')
 const junction=join(root,'redirect')
 symlinkSync(dir,junction,'junction')
 await assert.rejects(submit(db,junction),/链接|联接/)
 rmdirSync(junction)
 const duplicate=join(root,'copy')
 linkSync(join(dir,'lessons','0001-a.html'),duplicate)
 await assert.rejects(submit(db,dir),/硬链接/)
 unlinkSync(duplicate)
 for(const file of ['../outside.html','0002-b.js','0001-a.html']){
   manifest(['0001-a.html',file])
   await assert.rejects(submit(db,dir),/文件名/)
 }
 manifest()
 write('lessons/0002-b.html','文'.repeat(670000))
 await assert.rejects(submit(db,dir),/大小超限/)
 mkdirSync(join(dir,'assets'))
 write('assets/base.css',' '.repeat(800000))
 const files=Array.from({length:26},(_,i)=>String(i+1).padStart(4,'0')+'-step.html')
 manifest(files)
 for(const file of files)write('lessons/'+file,'<link rel="stylesheet" href="../assets/base.css"><p>正文</p>')
 await assert.rejects(submit(db,dir),/总大小/)
 manifest()
 write('lessons/0002-b.html','<script src="../assets/app.js"></script>')
 write('assets/app.js','fetch("/resource")')
 await assert.rejects(submit(db,dir),/网络/)
 assert.equal((await db.get('SELECT COUNT(*) n FROM courses')).n,0)
 for(const source of [
   '<img src="https://example.invalid/p.png">','<img srcset="remote.png 2x">',
   '<style>@import "remote.css"</style>','<p style="background:url(remote.jpg)">',
   '<script src="../../other.js"></script>','<script>import("./module.js")</script>',
   '<meta http-equiv="refresh" content="0">','<iframe></iframe>','<form></form>',
   '<template><img src="/image"></template>','<button onclick="go()">','<object></object>'
 ])assert.throws(()=>prepareLesson(source),undefined,source)
 write('assets/app.js','document.querySelector("p")')
 write('lessons/0001-a.html','<img src="data:image/png;base64,AAAA"><a href="https://example.org/">参考</a>')
 const id=await submit(db,dir)
 const {html}=await db.get('SELECT html FROM lessons WHERE course=? AND num=1',id)
 assert.match(html,/data:image\/png/)
 assert.match(html,/参考 https:\/\/example.org/)
 assert.doesNotMatch(html,/href=/)
})

test('SEC-02 正式管理员验证器、重放限制、授权过期、撤销与审核记录隔离',async t=>{
 const db=await database()
 const dir=mkdtempSync(join(tmpdir(),'zy-auth-')),file=join(dir,'factor.json')
 const owner='owner@example.test',secret=new Secret({size:20}).base32
 writeFileSync(file,JSON.stringify({email:owner,secret}))
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();unlinkSync(file);rmdirSync(dir);await db.close()})
 const base='http://127.0.0.1:'+server.address().port,origin=base.replace('http:','https:')
 const env={ORIGIN:origin,NODE_ENV:'production',ADMIN_TOTP_FILE:file,ADMIN_EMAIL:owner,
   SMTP_URL:'smtp://localhost',MAIL_FROM:'sender@example.test'}
 assert.throws(()=>site(db,{...env,ADMIN_EMAIL:'other@example.test'}))
 server.on('request',site(db,env))
 const hash=s=>createHash('sha256').update(s).digest('hex')
 const session=async(name,email=owner)=>{
   await db.run('INSERT INTO sessions VALUES(?,?,UNIX_TIMESTAMP()+86400)',hash(name),email)
   return '__Host-sid='+name
 }
 const first=await session('first'),second=await session('second'),reader=await session('reader','learner@example.test')
 const request=(cookie,path,data)=>fetch(base+path,{headers:{origin,cookie},redirect:'manual',
   method:data?'POST':'GET',body:data?new URLSearchParams(data):undefined})
 const verify=(cookie,code)=>request(cookie,'/admin/verify',{code})
 const course=await submit(db,'examples/layout')
 const action={status:'live',reason:'审核通过',revision:'0:0'}
 const ref=hash(hash('reader'))
 for(const cookie of [reader,first]){
   for(const path of ['/admin/orders','/admin/security','/admin/payments/2026-12-19','/admin','/admin/studio','/admin/studio/lesson','/admin/studio/publish','/api/admin/studio/lesson','/admin/versions/'+course]){
     assert.equal((await request(cookie,path)).status,302)
   }
   for(const path of ['/api/admin/orders','/review/'+course,'/admin/refund/other','/admin/revoke/'+ref]){
     assert.equal((await request(cookie,path,action)).status,403)
   }
   assert.equal((await request(cookie,'/content/'+course+'/2')).status,404)
 }
 const otp=new TOTP({secret})
 const code=otp.generate()
 assert.equal((await verify(reader,code)).status,403)
 const signed=await verify(first,code)
 assert.equal(signed.status,303)
 const admin=signed.headers.get('set-cookie').split(';')[0]
 assert.ok(admin!==first)
 assert.equal((await request(first,'/mine')).status,302)
 assert.equal((await request(admin,'/content/'+course+'/2')).status,200)
 assert.equal((await request(admin,'/review/'+course,action)).status,302)
 const log=await (await request(admin,'/admin/security')).text()
 assert.match(log,/课程上架/)
 assert.match(log,/审核通过/)
 assert.ok(!log.includes(secret)&&!log.includes(hash('reader')))
 assert.equal((await request(admin,'/admin/revoke/'+ref,{})).status,303)
 assert.equal((await request(reader,'/mine')).status,302)
 assert.equal((await db.get("SELECT COUNT(*) n FROM admin_events WHERE action='revoke'")).n,1)
 for(let i=0;i<5;i++)assert.equal((await verify(second,code)).headers.get('set-cookie'),null)
 assert.equal((await db.get('SELECT retry_at>UNIX_TIMESTAMP() AS blocked FROM admin_totp')).blocked,1)
 assert.equal((await request(second,'/admin')).headers.get('location'),'/admin/verify')
 await db.run('UPDATE admin_grants SET expires=UNIX_TIMESTAMP()')
 assert.equal((await request(admin,'/admin')).headers.get('location'),'/admin/verify')
 assert.equal((await request(admin,'/mine')).status,200)
 assert.equal((await request(admin,'/review/'+course,{status:'offline',reason:''})).status,403)
 await request(admin,'/logout',{})
 assert.equal((await db.get('SELECT COUNT(*) n FROM admin_grants')).n,0)
})

test('UX-01 登录只返回站内学习路径，登录前不创建订单',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const origin='http://127.0.0.1:'+server.address().port
 fixtures(db,server,origin)
 const course=await submit(db,'examples/layout')
 await db.run("UPDATE courses SET status='live'")
 const get=path=>fetch(origin+path,{redirect:'manual'})
 const target='/course/'+course+'/1'
 const link='/login?returnTo='+encodeURIComponent(target)
 assert.ok((await (await get(target)).text()).includes(link))
 assert.match(await (await get(link)).text(),/登录后返回原课程/)
 assert.equal((await get('/purchase/month')).headers.get('location'),'/login?returnTo=%2Fpurchase%2Fmonth')
 assert.equal((await get('/purchase/'+course)).headers.get('location'),'/login?returnTo=%2Fcourse%2F'+course)
 for(const path of [target,'/checkout/abc','/purchase/month','//other.test','https://other.test','/admin','/course/1/../admin','/course/1?x=2']){
   const email='test@example.test',code='123456'
   await db.run('INSERT INTO codes VALUES(?,?,UNIX_TIMESTAMP()+600,0)',email,createHash('sha256').update(code).digest('hex'))
   const res=await fetch(origin+'/verify?returnTo='+encodeURIComponent(path),{method:'POST',redirect:'manual',headers:{origin},body:new URLSearchParams({email,code})})
   assert.equal(res.status,302)
   assert.equal(res.headers.get('location'),[target,'/checkout/abc','/purchase/month'].includes(path)?path:'/')
 }
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders')).n,0)
})

test('LEG-01 海外发布信息、客服渠道和收款状态',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const base='http://127.0.0.1:'+server.address().port
 const env={ORIGIN:base.replace('http:','https:'),ADMIN_EMAIL:'private@example.test',
   SMTP_URL:'smtp://localhost',MAIL_FROM:'sender@example.test'}
 assert.throws(()=>configure({...env,SUPPORT_EMAIL:'help@example.test?cc=other'},null),/SUPPORT_EMAIL/)
 const visit=async(support,pay)=>{
   const handler=site(db,{...env,SUPPORT_EMAIL:support},pay)
   server.on('request',handler)
   try{
     const res=await fetch(base+'/terms')
     assert.equal(res.status,200)
     const html=await res.text()
     assert.ok(!html.includes(env.ADMIN_EMAIL))
     return html
   }finally{server.off('request',handler)}
 }
 const closed=await visit('',null)
 assert.match(closed,/当前未开放收款/)
 assert.ok(!closed.includes('mailto:'))
 const live=await visit('help@example.test',{})
 for(const label of ['人民币','当面付','海外','退款与售后','部分退款','隐私与账号','mailto:help@example.test','不自动扣款'])
   assert.ok(live.includes(label),label)
 assert.ok(!live.includes('当前未开放收款'))
})

test('SEC-01 正式邮箱登录、单次消费、错误上限、重发、过期和退出',async t=>{
 const db=await database(),inbox=[]
 const smtp=new SMTPServer({
   disabledCommands:['AUTH','STARTTLS'],disableReverseLookup:true,
   onData(stream,session,done){
     let raw=''
     stream.on('data',chunk=>{raw+=chunk})
     stream.on('end',()=>{
       const recipient=session.envelope.rcptTo[0].address
       if(recipient==='refuse@example.test')return done(new Error('refused'))
       const [headers,body]=raw.split('\r\n\r\n')
       const text=/encoding: base64/i.test(headers)?Buffer.from(body,'base64').toString():body.replace(/=\r\n/g,'')
       inbox.push({recipient,code:text.match(/\b\d{6}\b/)?.[0]})
       done()
     })
   }
 })
 const listener=smtp.listen(0,'127.0.0.1')
 await once(listener,'listening')
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();smtp.close();await db.close()})
 const base='http://127.0.0.1:'+server.address().port,origin=base.replace('http:','https:')
 const owner='owner@example.test',email='reader@example.test'
 const env={NODE_ENV:'production',ORIGIN:origin,ADMIN_EMAIL:owner,MAIL_FROM:'sender@example.test',
   SMTP_URL:'smtp://127.0.0.1:'+listener.address().port}
 assert.throws(()=>site(db,{...env,ORIGIN:base}))
 server.on('request',site(db,env))
 const request=(path,data,cookie='')=>fetch(base+path,{headers:{origin,cookie},redirect:'manual',
   method:data?'POST':'GET',body:data?new URLSearchParams(data):undefined})
 const send=async address=>{
   const response=await request('/login?admin=1',{email:address})
   assert.equal(response.status,200)
   assert.equal(response.headers.get('set-cookie'),null)
   assert.match(await response.text(),/重新发送验证码/)
   const mail=inbox.at(-1)
   assert.equal(mail.recipient,address.toLowerCase())
   assert.ok(mail.code)
   return mail.code
 }
 const verify=(email,code)=>request('/verify?admin=1',{email,code})
 assert.doesNotMatch(await (await request('/login')).text(),/学员体验|管理员体验/)
 for(const name of ['student@example.com','ADMIN@example.com']){
   assert.equal((await request('/login',{email:name})).status,400)
 }
 assert.equal(inbox.length,0)
 assert.equal((await request('/login',{email:'refuse@example.test'})).status,503)
 assert.equal((await db.get('SELECT COUNT(*) n FROM codes')).n,0)
 const old=await send(owner.toUpperCase()),code=await send(owner)
 assert.ok(old!==code)
 assert.equal((await verify(owner,old)).status,403)
 const responses=await Promise.all(Array.from({length:3},()=>verify(owner,code)))
 assert.deepEqual(responses.map(r=>r.status).sort(),[302,403,403])
 assert.equal((await db.get('SELECT COUNT(*) n FROM sessions')).n,1)
 const signed=responses.find(r=>r.status===302)
 assert.equal(signed.headers.get('location'),'/admin')
 const header=signed.headers.get('set-cookie')
 for(const flag of ['__Host-sid=','Path=/','Secure','HttpOnly','SameSite=Lax','Max-Age=86400'])assert.ok(header.includes(flag))
 const cookie=header.split(';')[0]
 assert.equal((await request('/admin',null,cookie)).headers.get('location'),'/admin/verify')
 assert.match(await (await request('/admin/verify',null,cookie)).text(),/尚未配置管理员验证器/)
 assert.equal((await request('/admin/verify',{code:'123456'},cookie)).status,403)
 assert.equal((await request('/admin',null,cookie.replace('__Host-sid','sid'))).status,302)
 assert.equal((await request('/logout',{},cookie)).status,302)
 assert.equal((await request('/admin',null,cookie)).status,302)
 const expired=await send(owner)
 await db.run('UPDATE codes SET expires=UNIX_TIMESTAMP() WHERE email=?',owner)
 assert.equal((await verify(owner,expired)).status,403)
 assert.equal((await request('/login',{email:owner})).status,429)
 const locked=await send(email)
 for(let i=0;i<5;i++)assert.equal((await verify(email,'000000')).status,403)
 assert.equal((await verify(email,locked)).status,403)
 const next='?returnTo=%2Fcourse%2F12%2F1'
 const sent=await (await request('/login'+next,{email})).text()
 assert.ok(sent.includes('action="/verify'+next+'"')&&sent.includes('action="/login'+next+'"'))
 const fresh=inbox.at(-1).code
 const user=await request('/verify'+next,{email:email.toUpperCase(),code:fresh})
 assert.equal(user.headers.get('location'),'/course/12/1')
 const sid=user.headers.get('set-cookie').split(';')[0]
 assert.equal((await request('/mine',null,sid)).status,200)
 assert.equal((await request('/admin',null,sid)).status,302)
 await db.run('UPDATE sessions SET expires=UNIX_TIMESTAMP()')
 assert.equal((await request('/mine',null,sid)).status,302)
 assert.equal((await verify(email,fresh)).status,429)
})

test('PAY-07 月卡到期、续费、叠加买断和累计退款时，目录与课件权限一致',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const origin='http://127.0.0.1:'+server.address().port,email='student@example.com'
 const session=fixtures(db,server,origin)
 const post=(cookie,path,data)=>fetch(origin+path,{method:'POST',headers:{origin,cookie},redirect:'manual',body:new URLSearchParams(data)})
 const login=session
 const student=await login(email),admin=await login('admin@example.com')
 const get=(path,cookie=student)=>fetch(origin+path,{headers:{cookie},redirect:'manual'})
 const review=async(id,status)=>{
   const {revision,selected}=await versions({db,params:{id:String(id)},query:{}})
   if(selected.status==='offline'&&status==='live')status='rollback'
   assert.equal((await post(admin,'/review/'+id,{status,reason:'测试',revision})).status,302)
 }
 const check=async(id,expected,cookie=student)=>{
   const catalog=await get('/course/'+id,cookie)
   assert.equal(catalog.status,expected===404?404:200)
   const html=(await catalog.text()).split('</main>')[0]
   assert.equal(html.includes('href="/course/'+id+'/2"'),expected===200,'目录 '+id)
   for(const prefix of ['/course/','/content/']){
     for(const [num,status] of [[1,expected===404?404:200],[2,expected]]){
       const path=prefix+id+'/'+num
       const res=await get(path,cookie)
       assert.equal(res.status,status,path)
       await res.text()
     }
   }
 }
 const mine=async(...ids)=>{
   const html=(await (await get('/mine')).text()).split('</main>')[0]
   const cards=[...html.matchAll(/href="\/course\/(\d+)" class="card"/g)].map(m=>Number(m[1]))
   assert.deepEqual(cards.sort(),ids.sort())
 }
 const css=await submit(db,'examples/layout'),photo=await submit(db,'examples/photo')
 await review(css,'live')
 await review(photo,'live')
 const start=Math.floor(Date.now()/1000),month=30*86400
 t.mock.timers.enable({apis:['Date'],now:start*1000})
 const paid=async(id,course,time)=>db.run(`INSERT INTO orders(id,email,course,amount,state,created,paid)
   VALUES(?,?,?,4900,'paid',?,?)`,id,email,course,time,time)
 await paid('first',null,start-month)
 await paid('owned',css,start-1)
 await check(photo,403)
 await check(css,200)
 await mine(css)
 await paid('renew',null,start)
 await check(photo,200)
 await check(photo,403,'')
 await mine(css,photo)
 await review(photo,'offline')
 await check(photo,404)
 await mine(css)
 await review(photo,'live')
 await check(photo,200)
 const photoUpdate=await submit(db,'examples/photo',photo)
 await review(photoUpdate,'live')
 await check(photo,404)
 await check(photoUpdate,200)
 await mine(css,photoUpdate)
 await review(photo,'live')
 await check(photoUpdate,404)
 await check(photo,200)
 const next=await submit(db,'examples/layout',css)
 await check(next,404)
 await review(next,'live')
 await check(css,200)
 await check(next,200)
 await mine(next,photo)
 await review(next,'offline')
 await check(next,200)
 await check(next,404,'')
 await mine(next,photo)
 await review(css,'live')
 await mine(css,photo)
 t.mock.timers.setTime((start+1)*1000)
 await paid('early',null,start+1)
 assert.equal(await expiry(db,email),start+2*month)
 t.mock.timers.setTime((start+2*month)*1000-1)
 await check(photo,200)
 t.mock.timers.setTime((start+2*month)*1000)
 await check(photo,403)
 await check(css,200)
 await check(next,200)
 await mine(css)
 t.mock.timers.setTime((start+2*month+60)*1000)
 await paid('restart',null,start+2*month+60)
 assert.equal(await expiry(db,email),start+3*month+60)
 await check(photo,200)
 await db.run("UPDATE orders SET provider_id='restart-trade' WHERE id='restart'")
 const approve=async(version,amount)=>{
   assert.equal((await post(student,'/refund/restart',{version,reason:'月卡退款'})).status,303)
   const {id}=await db.get("SELECT id FROM refunds WHERE active_order='restart'")
   assert.equal((await post(admin,'/admin/refund/'+id,{version:0,action:'approve',amount,confirm:'yes'})).status,303)
 }
 await approve(0,'9')
 assert.equal(await expiry(db,email),start+3*month+60)
 await check(photo,200)
 await approve(1,'40')
 assert.equal(await expiry(db,email),start+2*month)
 await check(photo,403)
 await check(css,200)
 await mine(css)
})

test('PAY-06 逐笔复核、并发审批、失败重试和累计全退只影响原订单',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const origin='http://127.0.0.1:'+server.address().port,email='student@example.com'
 const course=await submit(db,'examples/layout')
 const other=await submit(db,'examples/photo')
 await db.run("UPDATE courses SET status='live'")
 for(const [id,item] of [['a',course],['b',other],['month',null],['renew',null]]){
   await db.run(`INSERT INTO orders(id,email,course,amount,state,provider_id,paid,created)
     VALUES(?,?,?,4900,'paid',?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP())`,id,email,item,'tx-'+id)
 }
 const until=await expiry(db,email)
 const renewalPaid=(await db.get("SELECT paid FROM orders WHERE id='renew'")).paid
 const calls=[],amounts=new Map()
 let mode='timeout'
 const pay=refundGateway(()=>({async exec(method,{bizContent:b},opts){
   assert.equal(opts.validateSign,true)
   const reply={code:'10000',tradeNo:'tx-'+b.out_trade_no,outTradeNo:b.out_trade_no}
   if(method==='alipay.trade.refund'){
     calls.push(b.out_request_no)
     if(mode==='timeout')throw Error('timeout')
     amounts.set(b.out_request_no,b.refund_amount)
     return reply
   }
   assert.equal(method,'alipay.trade.fastpay.refund.query')
   if(mode==='empty')return {code:'10000',msg:'Success',traceId:'test'}
   if(!amounts.has(b.out_request_no))return {code:'40004',subCode:'ACQ.REFUND_NOT_EXIST'}
   return {...reply,outRequestNo:mode==='mismatch'?'other':b.out_request_no,refundStatus:'REFUND_SUCCESS',
     refundAmount:mode==='wrong'?'0.01':amounts.get(b.out_request_no)}
 }}))
 const session=fixtures(db,server,origin,pay)
 const post=(cookie,path,data)=>fetch(origin+path,{method:'POST',headers:{origin,cookie},redirect:'manual',body:new URLSearchParams(data)})
 const login=session
 const student=await login(email),admin=await login('admin@example.com')
 const apply=(id,version=0,cookie=student)=>post(cookie,'/refund/'+id,{reason:'测试',version})
 const active=id=>db.get('SELECT * FROM refunds WHERE active_order=?',id)
 const review=(r,action,amount='49.00',cookie=admin)=>post(cookie,'/admin/refund/'+r.id,
   {action,version:r.attempts,confirm:'yes',amount,note:'审核意见'})
 const state=async id=>(await db.get('SELECT state FROM orders WHERE id=?',id)).state
 assert.equal((await apply('a',0,admin)).status,409)
 assert.equal((await apply('a')).status,303)
 assert.equal((await apply('a')).status,409)
 let r=await active('a')
 assert.equal((await review(r,'approve','49',student)).status,403)
 assert.equal((await review(r,'reject')).status,303)
 assert.equal((await apply('a')).status,409)
 await apply('a',1)
 r=await active('a')
 for(const amount of ['0','-1','49.01','0.001','1e1'])assert.equal((await review(r,'approve',amount)).status,409)
 const responses=await Promise.all([review(r,'approve','10'),review(r,'approve','10')])
 assert.deepEqual(responses.map(x=>x.status).sort(),[303,409])
 assert.deepEqual(calls,[r.id])
 assert.equal((await active('a')).state,'pending')
 await review(await active('a'),'query')
 assert.equal((await active('a')).state,'failed')
 mode='empty'
 await review(await active('a'),'query')
 assert.equal((await active('a')).state,'pending')
 assert.deepEqual(calls,[r.id])
 await review(await active('a'),'retry')
 assert.deepEqual(calls,[r.id])
 mode='wrong'
 await review(await active('a'),'retry')
 assert.deepEqual(calls,[r.id,r.id])
 assert.equal((await active('a')).state,'pending')
 mode='wrong'
 await review(await active('a'),'query')
 assert.deepEqual(calls,[r.id,r.id])
 assert.equal(amounts.get(r.id),'10.00')
 assert.equal((await active('a')).state,'pending')
 mode='mismatch'
 await review(await active('a'),'query')
 assert.equal((await active('a')).state,'pending')
 mode='ok'
 await review(await active('a'),'retry')
 assert.equal(calls.length,2)
 assert.equal(await active('a'),undefined)
 assert.equal(await state('a'),'paid')
 await apply('a',2)
 r=await active('a')
 assert.equal((await review(r,'approve','39.01')).status,409)
 await review(r,'approve','39.00')
 assert.equal(await state('a'),'refunded')
 assert.equal(await state('b'),'paid')
 assert.equal(await expiry(db,email),until)
 await apply('month')
 await review(await active('month'),'approve')
 assert.equal(await state('renew'),'paid')
 assert.equal(await expiry(db,email),renewalPaid+30*86400)
 await apply('renew')
 await review(await active('renew'),'approve')
 const access=async id=>(await fetch(origin+'/content/'+id+'/2',{headers:{cookie:student}})).status
 assert.equal(await access(course),403)
 assert.equal(await access(other),200)
 assert.equal((await db.get("SELECT COUNT(*) n FROM payment_events WHERE source='refund' AND outcome='success'")).n,4)
 assert.equal((await db.get("SELECT COUNT(*) n FROM admin_events WHERE action='refund_approve' AND actor='admin@example.com'")).n,4)
})

test('PAY-05 支付宝单日明细解析、双向漏单、重复、退款复核与安全导出',()=>{
 const day='2026-12-19'
 const text=['#支付宝交易明细','支付宝交易号,商户订单号,业务类型,商品名称,订单金额（元）,完成时间,',
   '12345678901234567890\t,a,交易,"课程,第一节",10.01,2026-12-19 00:00:00,',
   'tx2,b,交易,商品,12.00,2026-12-19 23:59:59,',
   'tx2,c,交易,商品,12.00,2026-12-19 23:59:59,',
   'tx2,b,退款,商品,-12.00,2026-12-19 23:59:59,','#合计'].join('\r\n')
 const parse=s=>readBill(Buffer.from(s),day)
 const local=[{id:'a',provider_id:'12345678901234567890',amount:1001},
   {id:'b',provider_id:'tx3',amount:1100},{id:'d',provider_id:'tx4',amount:100}]
 const rows=compare(local,parse(text))
 const empty=parse(text.split('\r\n').slice(0,2).join('\r\n')+'\r\n#交易明细列表结束\r\n交易,0,0')
 assert.deepEqual(compare(local,empty).map(r=>r.issue),Array(3).fill('账单缺单'))
 assert.deepEqual(rows.map(r=>r.issue),['','重复交易、金额不符、交易号不符','重复交易、本站缺单','退款待复核','账单缺单'])
 assert.throws(()=>parse(text.replace(day,'2026-12-18')),/日期/)
 assert.throws(()=>parse(text.replace('10.01','10.001')),/格式/)
 assert.throws(()=>parse(text.replace('10.01','1e2')),/格式/)
 assert.match(csv([['=1+1','a"b']]),/"'=1\+1","a""b"/)
})

test('PAY-05 审计限管理员，拒绝伪造通知，跨日补单按付款日核对且不泄露原文',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const origin='http://127.0.0.1:'+server.address().port
 const session=fixtures(db,server,origin)
 const email='student@example.com'
 const body={out_trade_no:'testpay',trade_no:'tx1',trade_status:'TRADE_SUCCESS',total_amount:'49.00',
   gmt_payment:'2025-01-01 23:59:59',buyer_id:'private-buyer',sign:'private-sign'}
 await db.run('INSERT INTO orders(id,email,amount,created) VALUES(?,?,4900,UNIX_TIMESTAMP())',body.out_trade_no,email)
 assert.equal(await notify(db,{verify:()=>false},body),false)
 await refreshOrder(db,{query:async()=>body},body.out_trade_no,email,'recovery')
 await notify(db,{verify:()=>true},body)
 const today=new Date(Date.now()+28800000).toISOString().slice(0,10)
 let cookie=''
 const get=day=>fetch(origin+'/admin/payments/'+day,{headers:{cookie},redirect:'manual'})
 const login=async email=>{cookie=await session(email)}
 assert.equal((await get(today)).status,302)
 await login(email)
 assert.equal((await get(today)).status,302)
 await login('admin@example.com')
 assert.equal((await get('2025-02-30')).status,400)
 const {events,sales}=await (await get(today)).json()
 assert.equal(sales.length,0)
 assert.deepEqual(events.map(e=>[e.source,e.outcome]),[['notify','unchanged'],['recovery','credited'],['notify','unverified']])
 assert.equal(events[2].order_id,null)
 assert.doesNotMatch(JSON.stringify(events),/private-|@example|tx1/)
 assert.equal((await (await get('2025-01-01')).json()).sales.length,1)
 assert.equal((await (await get('2025-01-02')).json()).sales.length,0)
})

test('PAY-04 离线补查并发互斥，失败限次退避，重启不重置进度',async t=>{
 const db=await database()
 const server=createServer()
 t.after(async()=>{
   if(server.listening)await new Promise(resolve=>server.close(resolve))
   await db.close()
 })
 const email='student@example.com'
 for(const [id,state] of [['retry','failed'],['paid','paid'],['new','pending']]){
   await db.run('INSERT INTO orders(id,email,amount,state,created) VALUES(?,?,1900,?,UNIX_TIMESTAMP()-?)',
     id,email,state,id==='new'?0:1000)
 }
 const job=id=>db.get('SELECT *,next_at-UNIX_TIMESTAMP() AS delay FROM payment_checks WHERE order_id=?',id)
 const due=id=>db.run('UPDATE payment_checks SET next_at=UNIX_TIMESTAMP()-1 WHERE order_id=?',id)
 let calls=0
 const pay={query:async()=>{
   calls++
   await new Promise(resolve=>setTimeout(resolve,30))
   throw Error('sensitive')
 }}
 await backfillChecks(db)
 assert.equal(await job('paid'),undefined)
 await Promise.all(Array.from({length:4},()=>recoverOrders(db,pay)))
 assert.equal(calls,1)
 const first=await job('retry')
 assert.equal(first.result,'exception')
 assert.ok(first.delay>45)
 await backfillChecks(db)
 await recoverOrders(db,pay)
 assert.equal(calls,1)
 pay.query=async()=>{calls++;return {gateway:'not_found'}}
 for(let i=1;i<12;i++){
   await due('retry')
   await recoverOrders(db,pay)
 }
 await backfillChecks(db)
 await recoverOrders(db,pay)
 assert.equal(calls,12)
 assert.equal((await job('retry')).next_at,null)
 assert.equal((await job('retry')).result,'not_found')
 assert.equal((await job('new')).attempts,0)
 await due('new')
 pay.query=async id=>{
   calls++
   return {out_trade_no:id,trade_no:'tx-'+id,total_amount:'19.00',trade_status:'TRADE_SUCCESS'}
 }
 const stop=startRecovery(db,pay,{})
 server.once('close',stop)
 server.listen(0,'127.0.0.1')
 for(let i=0;i<100&&(await job('new')).result!=='checked';i++)await new Promise(r=>setTimeout(r,30))
 assert.equal((await job('new')).result,'checked')
 assert.equal((await job('new')).next_at,null)
 assert.ok(await expiry(db,email)>Date.now()/1000)
 assert.equal(calls,13)
})

test('PAY-03 超时仅按网关结果关单，延迟付款、全额退款和乱序通知不会误开课',async t=>{
 const db=await database()
 t.after(()=>db.close())
 const email='student@example.com'
 for(const id of ['late','timeout','refund','race','failed']){
   await db.run('INSERT INTO orders(id,email,amount,created) VALUES(?,?,1900,UNIX_TIMESTAMP()-1000)',id,email)
   await db.run('INSERT INTO checkouts(email,product,order_id,valid_until) VALUES(?,?,?,UNIX_TIMESTAMP()-1)',email,id,id)
 }
 const trade=(id,status)=>({trade_status:status,out_trade_no:id,trade_no:'tx-'+id,total_amount:'19.00'})
 const state=async id=>(await db.get('SELECT state FROM orders WHERE id=?',id)).state
 const pay={verify:()=>true,query:async()=>({gateway:'not_found'})}
 assert.equal(await refreshOrder(db,pay,'late',email),'not_found')
 assert.equal(await state('late'),'pending')
 assert.equal(await notify(db,pay,trade('late','UNKNOWN')),false)
 await notify(db,pay,trade('late','TRADE_SUCCESS'))
 await notify(db,pay,trade('late','WAIT_BUYER_PAY'))
 assert.equal(await state('late'),'paid')
 await notify(db,pay,{...trade('late','TRADE_SUCCESS'),refund_fee:'1.00'})
 assert.equal(await state('late'),'paid')
 await notify(db,pay,{...trade('refund','TRADE_CLOSED'),refund_fee:'19.00'})
 await notify(db,pay,trade('refund','TRADE_FINISHED'))
 assert.equal(await state('refund'),'refunded')
 await db.run("UPDATE orders SET state='failed' WHERE id='failed'")
 pay.query=async id=>trade(id,'TRADE_SUCCESS')
 await refreshOrder(db,pay,'failed',email)
 assert.equal(await state('failed'),'paid')
 pay.query=async id=>trade(id,'WAIT_BUYER_PAY')
 const response={code:'10000',outTradeNo:'timeout',tradeNo:'tx-timeout'}
 pay.close=(id,tradeNo)=>closeTrade({async exec(method,params,options){
   assert.equal(method,'alipay.trade.close')
   assert.deepEqual(params.bizContent,{out_trade_no:'timeout'})
   assert.equal(options.validateSign,true)
   return response
 }},id,tradeNo)
 response.tradeNo='wrong'
 assert.equal(await refreshOrder(db,pay,'timeout',email),'error')
 response.tradeNo='tx-timeout'
 response.outTradeNo='wrong'
 assert.equal(await refreshOrder(db,pay,'timeout',email),'error')
 assert.equal(await state('timeout'),'pending')
 response.outTradeNo='timeout'
 await refreshOrder(db,pay,'timeout',email)
 await notify(db,pay,trade('timeout','TRADE_SUCCESS'))
 assert.equal(await state('timeout'),'closed')
 pay.close=async id=>{
   await notify(db,pay,trade(id,'TRADE_SUCCESS'))
   return false
 }
 await refreshOrder(db,pay,'race',email)
 assert.equal(await state('race'),'paid')
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders')).n,5)
})

test('PAY-02 并发只生成一个付款码，刷新、换版和重试沿用原订单，付款后不可复购',async t=>{
 const db=await database()
 const course=await submit(db,'examples/layout')
 await db.run("UPDATE courses SET status='live' WHERE id=?",course)
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const origin='http://127.0.0.1:'+server.address().port
 const calls=[]
 let fail=false
 const pay={query:async()=>({gateway:'not_found'}),async create(id){
   calls.push(id)
   await new Promise(resolve=>setTimeout(resolve,80))
   if(fail)throw Error('timeout')
   return 'https://example.org/'+id
 }}
 const session=fixtures(db,server,origin,pay)
 let cookie=''
 const post=(path,params={})=>fetch(origin+path,{headers:{origin,cookie},redirect:'manual',method:'POST',body:new URLSearchParams({expectedFen:path==='/buy/month'?'4900':'3900',...params})})
 const get=path=>fetch(origin+path,{headers:{cookie},redirect:'manual'})
 const login=async email=>{cookie=await session(email)}
 await login('student@example.com')
 const review=await get('/purchase/'+course)
 assert.equal(review.status,200)
 assert.match(await review.text(),/长期有效/)
 assert.equal((await post('/buy/'+course,{expectedFen:'1'})).headers.get('location'),'/purchase/'+course+'?changed=1')
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders')).n,0)
 assert.equal(calls.length,0)
 const results=await Promise.all(Array.from({length:6},()=>post('/buy/'+course)))
 assert.equal(calls.length,1)
 assert.equal((await db.get('SELECT attempts FROM payment_checks WHERE order_id=?',calls[0])).attempts,0)
 const path='/checkout/'+calls[0]
 for(const r of results){
   assert.equal(r.status,303)
   assert.equal(r.headers.get('location'),path)
 }
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders')).n,1)
 const qr=async()=>{
   const page=await (await get(path)).text()
   return page.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/)?.[0]
 }
 const code=await qr()
 assert.ok(code)
 assert.equal(await qr(),code)
 await db.run('UPDATE payment_checks SET next_at=UNIX_TIMESTAMP() WHERE order_id=?',calls[0])
 await recoverOrders(db,pay)
 const mine=await (await get('/mine')).text()
 assert.doesNotMatch(mine,/自动补查|not_found/)
 assert.ok(mine.includes(path))
 assert.doesNotMatch(mine,/data:image\/png/)
 await login('admin@example.com')
 assert.match(await (await get('/admin')).text(),/支付宝暂无交易/)
 assert.equal((await get(path)).status,404)
 const version=await submit(db,'examples/layout',course)
 await post('/review/'+version,{status:'live',reason:'',revision:course+':0'})
 await login('student@example.com')
 await db.run('UPDATE courses SET price=5900 WHERE id=?',version)
 const resumed=await (await get('/purchase/'+version)).text()
 assert.match(resumed,/已有待付订单/)
 assert.match(resumed,/继续支付 ¥39/)
 assert.equal((await post('/buy/'+version,{expectedFen:'5900'})).headers.get('location'),'/purchase/'+version+'?changed=1')
 assert.equal((await post('/buy/'+version)).headers.get('location'),path)
 await db.run('UPDATE courses SET price=3900 WHERE id=?',version)
 assert.equal(calls.length,1)
 await db.run("UPDATE orders SET state='paid',paid=UNIX_TIMESTAMP() WHERE id=?",calls[0])
 const target='/course/'+version+'/2'
 assert.equal((await get(path)).headers.get('location'),target)
 assert.equal((await get('/purchase/'+version)).headers.get('location'),target)
 assert.equal((await (await get('/status/'+calls[0])).json()).destination,target)
 assert.equal((await post('/refresh/'+calls[0])).headers.get('location'),target)
 assert.equal((await post('/buy/'+version)).status,409)
 await login('admin@example.com')
 fail=true
 assert.equal((await post('/buy/'+version)).status,502)
 assert.equal((await db.get('SELECT state FROM orders WHERE id=?',calls[1])).state,'failed')
 assert.match(await (await get('/mine')).text(),/预下单失败/)
 fail=false
 assert.equal((await post('/buy/'+version)).status,303)
 assert.notEqual(calls[0],calls[1])
 assert.equal(calls[1],calls[2])
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders')).n,2)
 await db.run("INSERT INTO orders(id,email,amount,created) VALUES('existing','admin@example.com',4900,UNIX_TIMESTAMP())")
 const legacy=await post('/buy/month',{renewFrom:'0'})
 assert.equal(legacy.headers.get('location'),'/checkout/existing')
 assert.equal(calls.at(-1),'existing')
 await db.run("UPDATE checkouts SET valid_until=UNIX_TIMESTAMP()-1 WHERE order_id='existing'")
 assert.match(await (await get('/mine')).text(),/付款码已过期/)
 assert.match(await (await get('/checkout/existing')).text(),/重试原订单/)
 assert.equal((await post('/buy/month')).headers.get('location'),'/checkout/existing')
 assert.equal(calls.at(-1),'existing')
 await db.run("UPDATE orders SET state='closed' WHERE id='existing'")
 const stale=await post('/buy/month',{retryId:'existing'})
 assert.equal(stale.headers.get('location'),'/mine')
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders WHERE course IS NULL')).n,1)
 const fresh=await post('/buy/month')
 assert.equal(fresh.status,303)
 assert.notEqual(fresh.headers.get('location'),'/checkout/existing')
 assert.equal((await db.get("SELECT COUNT(*) n FROM orders WHERE course IS NULL")).n,2)
})

test('正式站漏通知时仅本人能查单，异常不入账，晚到回调不重复开通',async t=>{
 const db=await database()
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close()})
 const base='http://127.0.0.1:'+server.address().port
 const origin=base.replace('http:','https:')
 const user='buyer@example.com'
 const env={ORIGIN:origin,ADMIN_EMAIL:'admin@example.com',MAIL_FROM:'test@example.com',SMTP_URL:'smtp://localhost'}
 const body={out_trade_no:'mine',trade_no:'tx1',trade_status:'TRADE_SUCCESS',total_amount:'49.00'}
 let requests=0
 const pay={verify:()=>true,async query(id){
   requests++
   assert.equal(id,'mine')
   if(requests===1)throw Error('网关响应验签异常')
   return {...body}
 }}
 server.on('request',site(db,env,pay))
 await db.run('INSERT INTO sessions VALUES(?,?,UNIX_TIMESTAMP()+300)',createHash('sha256').update('abc').digest('hex'),user)
 for(const [id,email] of [['mine',user],['other','someone@example.com']])
   await db.run('INSERT INTO orders(id,email,amount,created) VALUES(?,?,4900,UNIX_TIMESTAMP())',id,email)
 const headers={cookie:'__Host-sid=abc',origin,accept:'application/json'}
 const check=id=>fetch(base+'/refresh/'+id,{method:'POST',headers,redirect:'manual'})
 assert.match(await (await fetch(base+'/mine',{headers})).text(),/action="\/refresh\/mine"/)
 assert.equal((await check('other')).status,404)
 assert.equal(requests,0)
 assert.deepEqual(await (await check('mine')).json(),{state:'pending',gateway:'error'})
 body.total_amount='0.01'
 assert.equal((await (await check('mine')).json()).state,'pending')
 body.total_amount='49.00'
 body.out_trade_no='other'
 assert.equal((await (await check('mine')).json()).state,'pending')
 body.out_trade_no='mine'
 assert.equal(await expiry(db,user),0)
 assert.equal((await (await check('mine')).json()).state,'paid')
 const until=await expiry(db,user)
 assert.ok(until>Date.now()/1000)
 assert.equal((await (await check('mine')).json()).state,'paid')
 assert.equal(requests,4)
 assert.ok(await notify(db,pay,body))
 assert.equal(await expiry(db,user),until)
 assert.equal((await db.get("SELECT state FROM orders WHERE id='other'")).state,'pending')
})

test('审核、隔离、购买、下架、续费',async t=>{
 const db=await database()
 const id=await submit(db,'examples/layout')
 const server=createServer().listen(0,'127.0.0.1')
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const session=fixtures(db,server,origin)
 t.after(async()=>{server.close();await db.close()})
 let cookie=''
 async function request(url,status=200,data){
  const r=await fetch(origin+url,{method:data?'POST':'GET',body:data?new URLSearchParams(data):undefined,
    headers:{origin,cookie},redirect:'manual'})
  const str=await r.text()
  assert.equal(r.status,status,url+' '+str.slice(0,100))
  if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
  return str
 }
 const confirm=order=>notify(db,{verify:()=>true},{out_trade_no:order.id,trade_no:'tx-'+order.id,
   trade_status:'TRADE_SUCCESS',total_amount:(order.amount/100).toFixed(2)})
 await request('/content/1/1',404)
 await request('/admin',302)
 cookie=await session('admin@example.com')
 await request('/admin')
 await request('/content/1/2')
 await request('/review/'+id,302,{status:'live',reason:'private-review-note',revision:'0:0'})
 await request('/logout',302,{})
 const catalog=await request('/')
 assert.match(catalog,/id="__next"/)
 assert.match(catalog,/CSS 布局入门/)
 assert.doesNotMatch(catalog,/private-review-note|admin@example.com|provider_id/)
 const detail=await request('/course/1')
 assert.doesNotMatch(detail,/private-review-note|admin@example.com|querySelectorAll/)
 await request('/course/1/1')
 const lesson=await request('/content/1/1')
 assert.match(lesson,/querySelectorAll/)
 await db.run('UPDATE lessons SET html=? WHERE course=1 AND num=1','<iframe src="/"></iframe>')
 await request('/content/1/1',422)
 await db.run('UPDATE lessons SET html=? WHERE course=1 AND num=1',lesson)
 await request('/content/1/2',403)
 await request('/course/1/2',403)
 cookie=await session('student@example.com')
 await request('/admin',302)
 assert.match(await request('/login?admin=1'),/当前账号没有管理权限/)
 await request('/review/1',403,{status:'offline',reason:''})
 await request('/buy/1',303,{amount:'1',expectedFen:'3900'})
 const order=await db.get('SELECT * FROM orders')
 assert.equal(order.amount,3900)
 await request('/content/1/2',403)
 assert.ok(await confirm(order))
 const mine=await request('/mine')
 assert.doesNotMatch(mine,/private-review-note|admin@example.com|provider_id/)
 await request('/content/1/2')
 await db.run("UPDATE courses SET status='offline'")
 await request('/content/1/2')
 await request('/buy/1',409,{})
 await request('/buy/month',303,{expectedFen:'4900',renewFrom:'0'})
 await request('/buy/month',303,{expectedFen:'4900',renewFrom:'0'})
 const month=await db.get('SELECT * FROM orders WHERE course IS NULL')
 assert.ok(await confirm(month))
 const until=await expiry(db,month.email)
 assert.ok(until>Date.now()/1000)
 await request('/buy/month',303,{expectedFen:'4900',renewFrom:'0'})
 assert.equal((await db.get('SELECT COUNT(*) n FROM orders WHERE course IS NULL')).n,1)
 await request('/buy/month',303,{expectedFen:'4900',renewFrom:String(until)})
 const renewal=await db.get("SELECT * FROM orders WHERE course IS NULL AND state='pending'")
 assert.ok(await confirm(renewal))
 assert.equal(await expiry(db,month.email),until+30*86400)
})
test('支付宝验签失败、金额不符、重放、退款关闭、月卡叠加',async()=>{
 const db=await database()
 for(const id of ['1','2'])await db.run("INSERT INTO orders(id,email,amount,created) VALUES(?,'a',4900,UNIX_TIMESTAMP())",id)
 const body={trade_status:'TRADE_SUCCESS',trade_no:'ali1',total_amount:'49.00',out_trade_no:'1'}
 const pay={verify:()=>true}
 assert.equal(await notify(db,{verify:()=>false},body),false)
 assert.equal(await notify(db,pay,{...body,total_amount:'0.01'}),false)
 assert.equal(await expiry(db,'a'),0)
 assert.ok(await notify(db,pay,body))
 const first=await expiry(db,'a')
 assert.ok(await notify(db,pay,body))
 assert.equal(await expiry(db,'a'),first)
 assert.ok(await notify(db,pay,{...body,trade_no:'ali2',out_trade_no:'2'}))
 assert.equal(await expiry(db,'a'),first+2592000)
 await notify(db,pay,{...body,trade_status:'TRADE_CLOSED'})
 await notify(db,pay,body)
 assert.equal((await db.get("SELECT state FROM orders WHERE id='1'")).state,'refunded')
 await db.close()
})
