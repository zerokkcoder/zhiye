import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:https'
import {generate} from 'selfsigned'
import {chromium} from 'playwright-core'
import {database,fixtures} from './fixtures.js'
import {closeRenderer} from './http.js'
import {checkCourse,submit} from '../server/import.js'

// Only the caller's test harness can provide an exercise. Never load executable
// test code from a course directory into the Node process.
export async function acceptCourse(dir,exercise){
  const course=checkCourse(dir)
  const cert=await generate([{name:'commonName',value:'localhost'}],{keySize:2048,algorithm:'sha256'})
  const db=await database()
  const server=createServer({key:cert.private,cert:cert.cert})
  let browser
  try{
    const id=await submit(db,dir)
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const origin='https://127.0.0.1:'+server.address().port
    const session=fixtures(db,server,origin)
    const admin=await session('admin@example.com')
    browser=await chromium.launch({channel:'chrome',headless:true})
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:360,height:800}})
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin===origin||url.protocol==='data:')return route.continue()
      errors.push('课件请求了外部资源')
      return route.abort()
    })
    const status=async(path,expected)=>{
      const res=await page.request.get(origin+path,{maxRedirects:0})
      assert.equal(res.status(),expected,path)
      await res.dispose()
    }
    const path='/course/'+id
    const content='/content/'+id+'/'
    await status(path,404)
    const approval=await page.request.post(origin+'/review/'+id,{
      headers:{origin,cookie:admin},form:{status:'live',revision:'0:0',reason:'隔离验收'},maxRedirects:0
    })
    assert.equal(approval.status(),302)
    const n=course.lessons.length
    async function lesson(num){
      const res=await page.goto(origin+path+'/'+num)
      assert.equal(res.status(),200)
      const frame=page.frameLocator('iframe')
      await status(content+num,200)
      await frame.locator('body').waitFor()
      const fits=body=>body.ownerDocument.documentElement.scrollWidth<=body.ownerDocument.documentElement.clientWidth+1
      assert.ok(await page.locator('body').evaluate(fits),'站点横向溢出')
      assert.ok(await frame.locator('body').evaluate(fits),'课件横向溢出 #'+num)
      if(exercise)await exercise(page,frame,num)
      console.log('通过',page.viewportSize().width+'px',num,course.lessons[num-1].title)
    }
    await lesson(1)
    for(let i=2;i<=n;i++){
      await status(path+'/'+i,403)
      await status(content+i,403)
    }
    const buyer='learner@example.com'
    const sid=await session(buyer)
    await page.context().addCookies([{name:'__Host-sid',value:sid.split('=')[1],secure:true,httpOnly:true,url:origin+'/'}])
    await status(content+2,403)
    await db.run("INSERT INTO orders(id,email,course,amount,state,created,paid) VALUES('course-check',?,?,?,'paid',UNIX_TIMESTAMP(),UNIX_TIMESTAMP())",
      buyer,id,course.price)
    for(let i=2;i<=n;i++)await lesson(i)
    await page.setViewportSize({width:1280,height:880})
    for(let i=1;i<=n;i++)await lesson(i)
    assert.deepEqual(errors,[])
    console.log('隔离验收通过，未调用支付或邮件服务')
  }finally{
    await browser?.close()
    server.close()
    await closeRenderer()
    await db.close()
  }
}

if(import.meta.main){
  if(process.argv.length!==3)throw Error('用法 npm run course:test -- ./private/my-course')
  await acceptCourse(process.argv[2])
}
