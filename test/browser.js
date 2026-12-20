import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import {closeRenderer} from './http.js'
import {fixtures,database} from './fixtures.js'
import {notify} from '../server/payment.js'
import {submit} from '../server/import.js'
import {mkdirSync} from 'node:fs'
import {createServer} from 'node:http'
import {createServer as createSecureServer} from 'node:https'
import {generate} from 'selfsigned'
import {once} from 'node:events'
mkdirSync('data',{recursive:true})
process.exitCode=1
const db=await database()
for(const slug of ['english','photo','layout'])await submit(db,'examples/'+slug)
await db.run("UPDATE courses SET status='live'")
await submit(db,'examples/layout',3)
const cert=await generate([{name:'commonName',value:'localhost'}],{keySize:2048,algorithm:'sha256'})
const server=createSecureServer({key:cert.private,cert:cert.cert}).listen(0,'127.0.0.1')
await once(server,'listening')
const ORIGIN='https://127.0.0.1:'+server.address().port
const session=fixtures(db,server,ORIGIN)
let browser
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
 const p=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1340,height:920}})
 p.setDefaultTimeout(12000)
 const login=async email=>{
   const cookie=await session(email)
   await p.context().addCookies([{name:'__Host-sid',value:cookie.split('=')[1],url:ORIGIN+'/',secure:true,httpOnly:true,sameSite:'Lax'}])
 }

 const errors=[]
 function track(page){
   page.on('pageerror',e=>errors.push(e.message))
   page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.location().url.split('?')[0]+' '+msg.text().slice(0,200))})
 }
 track(p)
 p.on('response',r=>{if(r.status()>=400)console.error(r.url(),r.status())})
 await p.goto(ORIGIN)
 assert.equal(await p.locator('.brand').innerText(),'拾页')
 assert.match(await p.title(),/拾页/)
 await p.locator('.filter').first().waitFor()
 await p.waitForSelector('#__next')
 await p.screenshot({path:'data/home.png'})
 await p.getByText('语言学习',{exact:true}).click()
 await p.waitForFunction(()=>document.querySelectorAll('.card').length===1)
 await p.getByRole('searchbox').fill('摄影')
 await p.getByText('暂无匹配课程').waitFor()
 await p.getByRole('searchbox').fill('')
 await p.setViewportSize({width:390,height:844})
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=390))
 await p.goto(ORIGIN+'/course/3/1')
 const frame=p.frameLocator('iframe')
 await frame.getByRole('button').first().click()
 await frame.getByText(/答对了/).waitFor()
 // Exercise the browser boundary independently of the import checks.
 const probe=await browser.newPage({ignoreHTTPSErrors:true})
 const sink=createServer((req,res)=>{hits++;res.writeHead(200,{'Access-Control-Allow-Origin':'*'});res.end()})
 let hits=0
 sink.listen(0,'127.0.0.1')
 await once(sink,'listening')
 try{
   await probe.context().addCookies([{name:'isolation_test',value:'visible',url:ORIGIN}])
   const url=ORIGIN+'/course/3/1'
   await probe.goto(url)
   assert.ok(await probe.evaluate(()=>document.cookie.includes('isolation_test=visible')))
   const iframe=probe.frame({url:ORIGIN+'/content/3/1'})
   const result=await iframe.evaluate(async endpoint=>{
     const blocked={}
     try{document.cookie}catch{blocked.cookie=true}
     try{parent.document.title}catch{blocked.parent=true}
     try{top.location.href=endpoint}catch{blocked.top=true}
     const violation=new Promise(resolve=>{
       document.addEventListener('securitypolicyviolation',e=>resolve(e.effectiveDirective),{once:true})
       setTimeout(()=>resolve('timeout'),2000)
     })
     try{await fetch(endpoint)}catch{blocked.fetch=true}
     blocked.directive=await violation
     return blocked
   },'http://127.0.0.1:'+sink.address().port+'/offline-check')
   assert.deepEqual(result,{cookie:true,parent:true,top:true,fetch:true,directive:'connect-src'})
   assert.equal(probe.url(),url)
   assert.equal(hits,0)
 }finally{await probe.close();sink.close()}
 await p.goto(ORIGIN+'/admin')
 await p.getByText('管理员登录').waitFor()
 await login('admin@example.com')
 await p.goto(ORIGIN+'/admin')
 await p.waitForURL('**/admin')
 await p.waitForSelector('#__next')
 await p.getByText('制课工作坊 ↗').click()
 await p.setViewportSize({width:390,height:844})
 await p.locator('select').selectOption({label:'编程'})
 assert.match(await p.locator('textarea').inputValue(),/Grid/)
 assert.equal(await p.locator('#create').innerText(),'npm run course:new -- grid-cards')
 await p.getByText('试学后续课',{exact:true}).click()
 assert.match(await p.locator('textarea').inputValue(),/0002-practice/)
 await p.getByText('整理发布稿',{exact:true}).click()
 assert.match(await p.locator('textarea').inputValue(),/priceFen/)
 await p.locator('#slug').fill('../bad')
 assert.equal(await p.locator('#submit').textContent(),'')
 assert.ok(await p.locator('#copy').isDisabled())
 await p.locator('#slug').fill('my-grid')
 assert.equal(await p.locator('#check').textContent(),'npm run course:check -- ./private/my-grid')
 await p.getByText('保留标识，重新提交').click()
 await p.getByText(/正确。新版本/).waitFor()
 await p.getByText('试做练习样板').click()
 const sample=p.frameLocator('iframe')
 await sample.getByRole('button',{name:'399 分',exact:true}).click()
 assert.match(await sample.locator('output').innerText(),/再试一次/)
 await sample.getByRole('button',{name:'3990 分'}).click()
 assert.match(await sample.locator('output').innerText(),/正确/)
 await p.getByText('课程上架速查表',{exact:true}).click()
 await p.getByText(/npm run import -- --revision/).waitFor()
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=390))
 await p.goto(ORIGIN+'/admin')
 await p.setViewportSize({width:1340,height:920})
 const day=await p.locator('input[type=date]').inputValue()
 const bill='支付宝交易号,商户订单号,业务类型,订单金额（元）,完成时间\n12345678901234567890,missing,交易,12.34,'+day+' 12:00:00'
 await p.locator('input[type=file]').setInputFiles({name:'bill.csv',mimeType:'text/csv',buffer:Buffer.from(bill)})
 await p.getByText('查看当日记录').click()
 await p.getByText(/本站缺单/).waitFor()
 for(const label of ['导出完整对账单','导出全部审计记录']){
   const download=p.waitForEvent('download')
   await p.getByText(label).click()
   const result=await download
   assert.ok(result.suggestedFilename().endsWith(day+'.csv'))
   assert.equal(await result.failure(),null)
 }
 await p.getByText('对比与审核',{exact:true}).click()
 await p.getByText('版本对比',{exact:true}).waitFor()
 await p.locator('input[name=reason]').fill('新课已核对')
 await p.getByText('审核上架',{exact:true}).click()
 await p.waitForURL('**/admin')
 await p.locator('a[href="/admin/versions/3"]').click()
 await p.getByText('新课已核对',{exact:true}).waitFor()
 await p.locator('input[name=reason]').fill('恢复首版')
 await p.getByText('恢复此版本').click()
 await p.waitForURL('**/admin')
 await p.getByText('后台安全',{exact:true}).click()
 await p.getByText(/课程上架 ·/).waitFor()
 await p.getByText(/课程下架 ·/).first().waitFor()
 await p.getByText('撤销并退出').click()
 await p.getByText('管理员登录').waitFor()
 await p.goto(ORIGIN+'/admin/security')
 assert.ok(p.url().includes('/login'))
 await login('admin@example.com')
 await p.goto(ORIGIN+'/admin')
 await p.waitForURL('**/admin')
 await p.getByText('退出').click()
 await p.goto(ORIGIN+'/login')
 await login('student@example.com')
 await p.goto(ORIGIN)
 await p.getByText(/开通月卡/).click()
 await p.waitForURL('**/checkout/*')
 const checkoutUrl=p.url()
 await db.run('UPDATE checkouts SET valid_until=UNIX_TIMESTAMP()+2 WHERE order_id=?',checkoutUrl.split('/').at(-1))
 await p.reload()
 assert.equal(p.url(),checkoutUrl)
 await p.getByText(/付款码已过期/).waitFor()
 assert.equal(await p.getByAltText('支付宝付款码').count(),0)
 await p.getByText('重试原订单').click()
 await p.getByAltText('支付宝付款码').waitFor()
 assert.equal(p.url(),checkoutUrl)
 await p.getByText('查看订单').click()
 await p.getByText('继续支付').click()
 assert.equal(p.url(),checkoutUrl)
 const id=checkoutUrl.split('/').at(-1)
 const requests=[]
 p.on('request',r=>{if(r.url().endsWith('/'+id))requests.push(r.method())})
 await p.getByText(/暂未查到交易/).waitFor({timeout:24000})
 assert.equal(requests[0],'GET')
 assert.ok(requests.includes('POST'))
 assert.ok(await notify(db,{verify:()=>true},{trade_no:'tx-test',out_trade_no:id,total_amount:'49.00',trade_status:'TRADE_SUCCESS'}))
 await p.getByText(/月卡有效至/).waitFor()
 await p.locator('.card[href="/course/2"]').click()
 await p.locator('a[href="/course/2/2"]').click()
 await p.frameLocator('iframe').getByRole('button').first().waitFor()
 await p.getByText('我的学习').click()
 await p.getByText('申请退款',{exact:true}).click()
 await p.getByLabel('退款原因').fill('测试退还月卡')
 await p.getByText('提交退款申请').click()
 await p.getByText(/待审核/).waitFor()
 await p.goto(ORIGIN+'/admin')
 await login('admin@example.com')
 await p.goto(ORIGIN+'/admin')
 await p.locator('input[name=amount]').fill('49.00')
 await p.locator('input[name=confirm]').check()
 await p.getByText('核准并退款').click()
 await p.getByText(/全站月卡 · 已退款/).waitFor()
 await p.goto(ORIGIN+'/login')
 await login('student@example.com')
 await p.goto(ORIGIN)
 await p.getByText('我的学习').click()
 await p.getByText('已全额退款').waitFor()
 assert.equal(await p.getByText(/月卡有效至/).count(),0)
 assert.equal(await p.locator('.card[href="/course/2"]').count(),0)
 await p.goto(ORIGIN+'/course/2')
 await p.getByText(/光圈与进光量 · 付费/).waitFor()
 assert.equal(await p.locator('a[href="/course/2/2"]').count(),0)
 assert.equal((await p.request.get(ORIGIN+'/content/2/2')).status(),403)
 assert.equal((await p.request.get(ORIGIN+'/content/2/1')).status(),200)
 assert.deepEqual(errors,[])
 console.log('browser ok')
}finally{await browser?.close();server.close();await closeRenderer();await db.close()}
process.exitCode=0
