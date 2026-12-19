import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import {site} from '../server.js'
import {database} from '../db.js'
import {submit} from '../import.js'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
mkdirSync('data',{recursive:true})
const db=await database('test')
for(const slug of ['english','photo','layout'])await submit(db,'examples/'+slug)
await db.run("UPDATE courses SET status='live'")
await submit(db,'examples/layout')
const ORIGIN='http://127.0.0.1:3257'
const server=site(db,{DEMO:'1',ORIGIN}).listen(3257,'127.0.0.1')
let browser
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
 const p=await browser.newPage({viewport:{width:1340,height:920}})
 p.setDefaultTimeout(5000)
 p.on('pageerror',console.error)
 await p.goto(pathToFileURL('studio/lessons/0001-first-course.html').href)
 await p.locator('select').selectOption({label:'编程'})
 assert.match(await p.locator('textarea').inputValue(),/Grid/)
 await p.getByText('保留标识，重新提交').click()
 await p.getByText(/正确。新版本/).waitFor()
 p.on('response',r=>{if(r.status()>=400)console.error(r.url(),r.status())})
 await p.goto(ORIGIN)
 await p.screenshot({path:'data/home.png'})
 await p.getByText('语言学习',{exact:true}).click()
 assert.equal(await p.locator('.card:visible').count(),1)
 await p.setViewportSize({width:390,height:844})
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=390))
 await p.goto(ORIGIN+'/course/3/1')
 const frame=p.frameLocator('iframe')
 await frame.getByRole('button').first().click()
 await frame.getByText(/答对了/).waitFor()
 await p.goto(ORIGIN+'/login')
 await p.getByText('管理员体验').click()
 await p.getByText('管理后台').click()
 await p.getByText('审核上架',{exact:true}).click()
 await p.getByText('退出').click()
 await p.goto(ORIGIN+'/login')
 await p.getByText('学员体验').click()
 await p.getByText(/开通月卡/).click()
 await p.getByText('模拟支付成功').click()
 await p.getByText(/月卡有效至/).waitFor()
 // Use the real checkout script with a local fixture, never the merchant gateway.
 const checkout=await browser.newPage()
 await checkout.route(ORIGIN+'/test-checkout',route=>route.fulfill({
   contentType:'text/html',
   body:'<img data-order="sample" data-sandbox="false"><p id="gateway"></p><script src="/static/site.js"></script>'
 }))
 const requests=[]
 await checkout.route(ORIGIN+'/**/sample',route=>{
   requests.push(route.request().method())
   return route.fulfill({json:{state:'pending',gateway:'waiting'}})
 })
 await checkout.goto(ORIGIN+'/test-checkout')
 await checkout.getByText(/等待买家付款/).waitFor({timeout:23000})
 assert.equal(requests[0],'GET')
 assert.equal(requests.at(-1),'POST')
 assert.ok(requests.slice(0,-1).every(method=>method==='GET'))
 console.log('browser ok')
}finally{await browser?.close();server.close();await db.close()}
