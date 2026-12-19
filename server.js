import express from 'express'
import helmet from 'helmet'
import {rateLimit} from 'express-rate-limit'
import {randomBytes,randomInt,createHash} from 'node:crypto'
import nodemailer from 'nodemailer'
import QRCode from 'qrcode'
import {database} from './db.js'
import {alipay,notify,expiry,refreshOrder} from './payment.js'

const hash=s=>createHash('sha256').update(s).digest('hex')
const token=()=>randomBytes(24).toString('hex')
const limit=(n,options={})=>rateLimit({windowMs:600000,limit:n,message:'请求频繁，请稍后再试',...options})
const now=()=>Math.floor(Date.now()/1000)
export function site(db,env,pay=alipay(env)){
  const {get,all,run}=db
  const app=express()
  const demo=env.DEMO==='1'
  const sandbox=pay?.sandbox===true
  if(sandbox&&(!demo||!['sandbox','test'].includes(db.mode)))throw Error('沙箱仅限本机测试库')
  const origin=env.ORIGIN
  const monthly=Number(env.MONTH_PRICE_FEN||4900)
  if(!Number.isSafeInteger(monthly)||monthly<1||monthly>10000000) throw Error('月卡价格无效')
  if(new URL(origin).origin!==origin || (demo ? (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||(pay&&!sandbox)||env.NODE_ENV==='production') :
    (!origin.startsWith('https://')||!env.ADMIN_EMAIL||!env.SMTP_URL||!env.MAIL_FROM)))
    throw Error('检查 ORIGIN、管理员和邮件配置，演示仅限本机')
  const mail=demo?null:nodemailer.createTransport(env.SMTP_URL)
  if(env.PROXY==='1')app.set('trust proxy',1)
  app.set('view engine','ejs')
  app.use(helmet({referrerPolicy:{policy:'same-origin'},strictTransportSecurity:!demo,contentSecurityPolicy:{directives:{
    'upgrade-insecure-requests':demo?null:[], 'frame-src':["'self'"],'frame-ancestors':["'self'"]
  }}}))
  if(demo)app.use((req,res,next)=>{
    if(req.method==='POST'&&req.path==='/alipay/notify')return next()
    if(req.headers.host!==new URL(origin).host||req.headers.forwarded||
      Object.keys(req.headers).some(h=>h.startsWith('x-forwarded-')||h==='x-real-ip'))return res.sendStatus(403)
    next()
  })
  app.use('/static',express.static('public'))
  app.use(express.urlencoded({extended:false,limit:'32kb'}))
  app.post('/alipay/notify',async (req,res)=>{
    res.type('text/plain')
    if(sandbox&&pay.notifyUrl)res.set('X-Zy-Notify','sandbox')
    try{if(await notify(db,pay,req.body))return res.send('success')}catch{console.error('支付宝通知校验失败')}
    res.status(400).send('failure')
  })
  const cookie=sandbox?'sandbox_sid':demo?'sid':'__Host-sid'
  const options={httpOnly:true,sameSite:'lax',secure:!demo,path:'/'}
  app.use(async (req,res,next)=>{
    res.set('Cache-Control','private, no-store')
    if(req.headers.host!==new URL(origin).host || (req.method==='POST'&&req.headers.origin!==origin))
      return res.sendStatus(403)
    const sid=(req.headers.cookie||'').split('; ').find(x=>x.startsWith(cookie+'='))?.split('=')[1]
    req.digest=hash(sid||'')
    const email=(await get('SELECT email FROM sessions WHERE digest=? AND expires>UNIX_TIMESTAMP()',req.digest))?.email||''
    const admin=!!email&&email===(demo?'admin@example.com':env.ADMIN_EMAIL.toLowerCase())
    const until=email?await expiry(db,email):0
    const owned=!email?new Set():new Set((await all("SELECT slug FROM orders JOIN courses ON courses.id=orders.course WHERE email=? AND state='paid'",email)).map(r=>r.slug))
    const active=until>now()
    const access=c=>admin||owned.has(c.slug)||(active&&c.status==='live')
    const view=(page,props={})=>res.render('index',{page,...props})
    Object.assign(res.locals,{email,admin,demo,sandbox,active,access,until,monthly,owned,canQuery:!!pay?.query,enabled:sandbox?pay.ready():demo||!!pay,
      support:env.SUPPORT_EMAIL||env.ADMIN_EMAIL||'demo@example.com',money:f=>'¥'+Number((f/100).toFixed(2)),
      date:t=>new Date(t*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})})
    req.view=view
    next()
  })
  const login=async (req,res,next)=>res.locals.email?next():res.redirect('/login')
  const staff=async (req,res,next)=>res.locals.admin?next():res.sendStatus(403)
  async function signIn(req,res,email){
    const sid=token()
    await run('DELETE FROM sessions WHERE expires<=UNIX_TIMESTAMP() OR digest=?',req.digest)
    await run('DELETE FROM codes WHERE expires<=UNIX_TIMESTAMP()')
    await run('INSERT INTO sessions VALUES(?,?,?)',hash(sid),email,now()+86400)
    res.cookie(cookie,sid,{...options,maxAge:86400000}).redirect('/')
  }
  app.get('/login',async (req,res)=>req.view('login',{address:''}))
  app.post('/login',limit(10),async (req,res,next)=>{
    const email=String(req.body?.email||'').trim().toLowerCase()
    if(demo){
      if(!['admin@example.com','student@example.com'].includes(email))return res.sendStatus(400)
      return signIn(req,res,email)
    }
    if(email.length>200||!/^[-a-z0-9_.+]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))return res.status(400).send('邮箱格式有误')
    req.address=email
    next()
  },limit(3,{keyGenerator:req=>req.address}),async (req,res)=>{
    const code=String(randomInt(100000,1000000))
    const email=req.address
    await run('REPLACE INTO codes VALUES(?,?,?,0)',email,hash(code),now()+600)
    await mail.sendMail({from:env.MAIL_FROM,to:email,subject:'知页登录验证码',text:'验证码为 '+code+'，10 分钟内有效，请勿转发。'})
    req.view('login',{address:email})
  })
  app.post('/verify',limit(12),async (req,res)=>{
    const {email,code}=req.body||{}
    if(demo||typeof email!=='string'||typeof code!=='string')return res.sendStatus(400)
    const row=await get('SELECT * FROM codes WHERE email=? AND attempts<5 AND expires>UNIX_TIMESTAMP()',email)
    if(!row||row.digest!==hash(code)){
      await run('UPDATE codes SET attempts=attempts+1 WHERE email=?',email)
      return res.status(403).send('验证码错误或已过期，请返回重试')
    }
    const used=await run('DELETE FROM codes WHERE email=? AND digest=? AND attempts<5 AND expires>UNIX_TIMESTAMP()',email,row.digest)
    if(!used.affectedRows)return res.sendStatus(403)
    await signIn(req,res,email)
  })
  app.post('/logout',async (req,res)=>{
    await run('DELETE FROM sessions WHERE digest=?',req.digest)
    res.clearCookie(cookie,options).redirect('/')
  })
  const catalog=async()=>await all("SELECT * FROM courses WHERE status='live' ORDER BY id DESC")
  app.get('/',async (req,res)=>req.view('home',{courses:await catalog()}))
  app.get('/terms',async (req,res)=>req.view('terms'))
  app.get('/mine',login,async (req,res)=>{
    const orders=await all('SELECT o.*,c.title FROM orders o LEFT JOIN courses c ON c.id=o.course WHERE email=? ORDER BY o.created DESC',res.locals.email)
    const courses=(await all("SELECT * FROM courses WHERE status IN ('live','offline') ORDER BY status,id DESC"))
      .filter(res.locals.access).filter((c,i,a)=>a.findIndex(x=>x.slug===c.slug)===i)
    req.view('mine',{orders,courses})
  })
  app.get('/admin',staff,async (req,res)=>req.view('admin',{courses:await all('SELECT * FROM courses ORDER BY id DESC'),
    orders:await all('SELECT o.*,c.title FROM orders o LEFT JOIN courses c ON c.id=o.course ORDER BY o.created DESC LIMIT 100')}))
  app.post('/review/:id',staff,async (req,res)=>{
    const {status,reason}=req.body||{}
    if(!['live','rejected','offline'].includes(status)||typeof reason!=='string'||reason.length>300||
      (status==='rejected'&&!reason.trim()))return res.status(400).send('退回时请填写原因')
    await db.transaction(async({get,run})=>{
      const c=await get('SELECT * FROM courses WHERE id=? FOR UPDATE',req.params.id)
      if(!c||(status==='offline'?c.status!=='live':!['pending','offline'].includes(c.status)))return
      if(status==='live')await run("UPDATE courses SET status='offline' WHERE slug=? AND status='live'",c.slug)
      await run('UPDATE courses SET status=?,reason=?,reviewer=?,reviewed=UNIX_TIMESTAMP() WHERE id=?',status,reason,res.locals.email,c.id)
    })
    res.redirect('/admin')
  })
  app.get('/course/:id{/:num}',async (req,res)=>{
    const c=await get('SELECT * FROM courses WHERE id=?',req.params.id)
    const {admin,owned,access}=res.locals
    if(!c||!(admin||c.status==='live'||(c.status==='offline'&&owned.has(c.slug))))return res.sendStatus(404)
    const lessons=await all('SELECT num,title FROM lessons WHERE course=? ORDER BY num',c.id)
    const num=Number(req.params.num||0)
    if(!req.params.num)return req.view('detail',{c,lessons,num})
    if(!Number.isInteger(num)||!lessons[num-1])return res.sendStatus(404)
    if(num!==1&&!access(c))return res.sendStatus(403)
    req.view('detail',{c,lessons,num})
  })
  app.get('/content/:id/:num',async (req,res)=>{
    const c=await get('SELECT * FROM courses WHERE id=?',req.params.id)
    if(!c||!(res.locals.admin||c.status==='live'||(c.status==='offline'&&res.locals.owned.has(c.slug))))return res.sendStatus(404)
    if(req.params.num!=='1'&&!res.locals.access(c))return res.sendStatus(403)
    const row=await get('SELECT html FROM lessons WHERE course=? AND num=?',c.id,req.params.num)
    if(!row)return res.sendStatus(404)
    res.set('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
    res.send(row.html)
  })
  app.post('/buy/:item',login,limit(20),async (req,res)=>{
    if(req.body?.channel!==undefined)return res.status(400).send('支付方式已更新，请返回课程页面使用支付宝当面付。')
    if(!res.locals.enabled)return res.status(503).send('收款暂未开通')
    const c=req.params.item==='month'?null:await get("SELECT * FROM courses WHERE id=? AND status='live'",req.params.item)
    if(c===undefined||c&&res.locals.owned.has(c.slug))return res.sendStatus(409)
    const amount=c?.price??monthly
    const id=token().slice(0,32)
    await run('INSERT INTO orders(id,email,course,amount,created) VALUES(?,?,?,?,UNIX_TIMESTAMP())',id,res.locals.email,c?.id??null,amount)
    const title=c?.title||'全站月卡 · 30 天'
    let qr=null
    if(pay){
      try{
        qr=await QRCode.toDataURL(await pay.create(id,amount,title))
      }
      catch(err){
        if(!sandbox)throw err
        return res.status(502).send('沙箱预下单失败。请核对自定义密钥、当面付权限与网关连接。')
      }
    }
    req.view('checkout',{title,id,amount,qr})
  })
  if(demo&&!sandbox)app.post('/simulate/:id',login,async (req,res)=>{
    await run("UPDATE orders SET state='paid',paid=UNIX_TIMESTAMP() WHERE id=? AND email=? AND state='pending'",req.params.id,res.locals.email)
    res.redirect('/mine')
  })
  if(pay?.query)app.post('/refresh/:id',login,limit(sandbox?160:45,{keyGenerator:(_,res)=>res.locals.email}),async(req,res)=>{
    let gateway
    try{gateway=await refreshOrder(db,pay,req.params.id,res.locals.email)}
    catch{gateway='error'}
    if(gateway==='missing')return res.sendStatus(404)
    const order=await get('SELECT state FROM orders WHERE id=? AND email=?',req.params.id,res.locals.email)
    if(!order)return res.sendStatus(404)
    if(req.headers.accept==='application/json')
      return res.json({...order,gateway})
    if(order.state==='pending'&&gateway==='error')return res.status(502).send('支付宝查单失败，请稍后重试，勿重复付款。')
    res.redirect('/mine')
  })
  app.get('/status/:id',login,async (req,res)=>res.json(await get('SELECT state FROM orders WHERE id=? AND email=?',req.params.id,res.locals.email)||{}))
  app.use((err,req,res,next)=>{
    console.error(err.name,err.code||'',demo&&!sandbox?err.stack:'')
    res.status(500).send('暂时无法处理，请稍后重试或联系站点客服。')
  })
  return app
}
if(import.meta.main){
  const env=process.env
  if(env.DEMO==='1')throw Error('本机体验请使用 npm run demo 或 npm run sandbox')
  const app=site(await database(),env)
  app.listen(Number(env.PORT||3000),env.DEMO==='1'?'127.0.0.1':env.HOST||'127.0.0.1',()=>console.log(env.ORIGIN))
}
