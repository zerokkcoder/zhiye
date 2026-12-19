import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import {site} from '../server/index.js'
import {database} from '../server/db.js'
import {submit} from '../server/import.js'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
mkdirSync('data',{recursive:true})
// Nitro installs an uncaught exception handler. Keep a failing exit status until all assertions pass.
process.exitCode=1
const db=await database('test')
for(const slug of ['english','photo','layout'])await submit(db,'examples/'+slug)
await db.run("UPDATE courses SET status='live'")
await submit(db,'examples/layout')
const ORIGIN='http://127.0.0.1:3257'
const server=site(db,{DEMO:'1',ORIGIN}).listen(3257,'127.0.0.1')
const merchant=createServer().listen(0,'127.0.0.1')
await once(merchant,'listening')
const base='http://127.0.0.1:'+merchant.address().port
const origin=base.replace('http:','https:')
merchant.on('request',site(db,{
 ORIGIN:origin,ADMIN_EMAIL:'admin@example.com',MAIL_FROM:'test@example.com',SMTP_URL:'smtp://localhost'
},{create:async()=> 'https://example.org/test-only',query:async()=>({gateway:'waiting'})}))
let browser
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
 const p=await browser.newPage({viewport:{width:1340,height:920}})
 p.setDefaultTimeout(5000)
 const errors=[]
 function track(page){
   page.on('pageerror',e=>errors.push(e.message))
   page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.location().url.split('?')[0]+' '+msg.text().slice(0,200))})
 }
 await p.goto(pathToFileURL('studio/lessons/0001-first-course.html').href)
 await p.locator('select').selectOption({label:'编程'})
 assert.match(await p.locator('textarea').inputValue(),/Grid/)
 await p.getByText('保留标识，重新提交').click()
 await p.getByText(/正确。新版本/).waitFor()
 track(p)
 p.on('response',r=>{if(r.status()>=400)console.error(r.url(),r.status())})
 await p.goto(ORIGIN)
 assert.equal(await p.locator('.brand').innerText(),'拾页')
 assert.match(await p.title(),/拾页/)
 await p.locator('.filter').first().waitFor()
 await p.waitForFunction(()=>!!document.querySelector('#__nuxt')?.__vue_app__)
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
 const probe=await browser.newPage()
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
 await p.getByText('管理员体验').click()
 await p.waitForURL('**/admin')
 await p.waitForFunction(()=>!!document.querySelector('#__nuxt')?.__vue_app__)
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
 await p.getByText('审核上架',{exact:true}).click()
 await p.getByText('后台安全',{exact:true}).click()
 await p.getByText(/课程上架 ·/).waitFor()
 await p.getByText(/课程下架 ·/).waitFor()
 await p.getByText('撤销并退出').click()
 await p.getByText('管理员登录').waitFor()
 assert.equal((await p.request.get(ORIGIN+'/admin/security',{maxRedirects:0})).status(),302)
 await p.getByText('管理员体验').click()
 await p.waitForURL('**/admin')
 await p.getByText('退出').click()
 await p.goto(ORIGIN+'/login')
 await p.getByText('学员体验').click()
 await p.getByText(/开通月卡/).click()
 await p.waitForURL('**/checkout/*')
 const checkoutUrl=p.url()
 await db.run('UPDATE checkouts SET valid_until=UNIX_TIMESTAMP()+2 WHERE order_id=?',checkoutUrl.split('/').at(-1))
 await p.reload()
 assert.equal(p.url(),checkoutUrl)
 await p.getByText(/付款码已过期/).waitFor()
 assert.equal(await p.getByText('模拟支付成功').count(),0)
 await p.getByText('重试原订单').click()
 await p.getByText('模拟支付成功').waitFor()
 assert.equal(p.url(),checkoutUrl)
 await p.getByText('查看订单').click()
 await p.getByText('继续支付').click()
 assert.equal(p.url(),checkoutUrl)
 await p.getByText('模拟支付成功').click()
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
 await p.getByText('管理员体验').click()
 await p.locator('input[name=amount]').fill('49.00')
 await p.locator('input[name=confirm]').check()
 await p.getByText('核准并退款').click()
 await p.getByText(/全站月卡 · 已退款/).waitFor()
 await p.goto(ORIGIN+'/login')
 await p.getByText('学员体验').click()
 await p.getByText('我的学习').click()
 await p.getByText('已全额退款').waitFor()
 assert.equal(await p.getByText(/月卡有效至/).count(),0)
 assert.equal(await p.locator('.card[href="/course/2"]').count(),0)
 await p.goto(ORIGIN+'/course/2')
 await p.getByText(/光圈与进光量 · 付费/).waitFor()
 assert.equal(await p.locator('a[href="/course/2/2"]').count(),0)
 assert.equal((await p.request.get(ORIGIN+'/content/2/2')).status(),403)
 assert.equal((await p.request.get(ORIGIN+'/content/2/1')).status(),200)
 // Render a real production-mode Nuxt checkout with an isolated DB and fake gateway.
 await db.run('INSERT INTO sessions VALUES(?,?,UNIX_TIMESTAMP()+300)',
   createHash('sha256').update('fixture').digest('hex'),'fixture@example.com')
 const response=await fetch(base+'/buy/month',{method:'POST',headers:{origin,cookie:'__Host-sid=fixture'},
   body:new URLSearchParams(),redirect:'manual'})
 assert.equal(response.status,303)
 const rendered=await fetch(base+response.headers.get('location'),{headers:{cookie:'__Host-sid=fixture'}})
 assert.equal(rendered.status,200)
 const html=await rendered.text()
 const order=(await db.get('SELECT id FROM orders WHERE email=?','fixture@example.com')).id
 const checkout=await browser.newPage()
 track(checkout)
 await checkout.route(ORIGIN+'/buy/month',route=>route.fulfill({
   contentType:'text/html',body:html,headers:{'content-security-policy':rendered.headers.get('content-security-policy')}
 }))
 const requests=[]
 await checkout.route(ORIGIN+'/**/'+order,route=>{
   requests.push(route.request().method())
   return route.fulfill({json:{state:'pending',gateway:'waiting'}})
 })
 await checkout.goto(ORIGIN+'/buy/month')
 await checkout.getByText(/等待买家付款/).waitFor({timeout:23000})
 assert.equal(requests[0],'GET')
 assert.equal(requests.at(-1),'POST')
 assert.ok(requests.slice(0,-1).every(method=>method==='GET'))
 assert.deepEqual(errors,[])
 console.log('browser ok')
}finally{await browser?.close();server.close();merchant.close();await db.close()}
process.exitCode=0
