import express from 'express'
import helmet from 'helmet'
import {rateLimit} from 'express-rate-limit'
import {randomBytes,createHash} from 'node:crypto'
import {registerAuth} from './auth.js'
import {adminFactor,recordAdmin,registerAdmin} from './admin.js'
import {prepareLesson} from './lesson.js'
import {registerPages} from './pages.js'
import {registerCheckout} from './checkout.js'
import {registerRefunds} from './refunds.js'
import {handler} from '../.output/server/index.mjs'
import {database} from './db.js'
import {startRecovery} from './recovery.js'
import {alipay,notify,expiry,refreshOrder} from './payment.js'

const hash=s=>createHash('sha256').update(s).digest('hex')
const token=()=>randomBytes(24).toString('hex')
const limit=(n,options={})=>rateLimit({windowMs:600000,limit:n,message:'请求频繁，请稍后再试',...options})
const now=()=>Math.floor(Date.now()/1000)
export function site(db,env,pay=alipay(env)){
  const {get,all}=db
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
  if(env.PROXY==='1')app.set('trust proxy',1)
  app.use((req,res,next)=>{
    req.pageNonce=randomBytes(18).toString('base64')
    next()
  })
  app.use(helmet({referrerPolicy:{policy:'same-origin'},strictTransportSecurity:!demo,contentSecurityPolicy:{directives:{
    'script-src':["'self'",req=>"'nonce-"+req.pageNonce+"'"],
    'upgrade-insecure-requests':demo?null:[], 'frame-src':["'self'"],'frame-ancestors':["'self'"]
  }}}))
  if(demo)app.use((req,res,next)=>{
    if(req.method==='POST'&&req.path==='/alipay/notify')return next()
    if(req.headers.host!==new URL(origin).host||req.headers.forwarded||
      Object.keys(req.headers).some(h=>h.startsWith('x-forwarded-')||h==='x-real-ip'))return res.sendStatus(403)
    next()
  })
  app.use('/static',express.static('public',{index:false,fallthrough:false}))
  app.use('/_nuxt',express.static('.output/public/_nuxt',{index:false,immutable:true,maxAge:'1y'}))
  app.use(express.urlencoded({extended:false,limit:'32kb'}))
  // Nitro handles the callback before browser-only origin and session checks.
  app.post('/alipay/notify',(req,res)=>{
    req.services={sandbox,pay,handleNotify:body=>notify(db,pay,body)}
    return handler(req,res)
  })
  const cookie=sandbox?'sandbox_sid':demo?'sid':'__Host-sid'
  const otp=demo?null:adminFactor(env)
  const factor=otp?hash(otp.secret.base32):null
  app.use(async (req,res,next)=>{
    res.set('Cache-Control','private, no-store')
    if(req.headers.host!==new URL(origin).host || (req.method==='POST'&&req.headers.origin!==origin))
      return res.sendStatus(403)
    const sid=(req.headers.cookie||'').split('; ').find(x=>x.startsWith(cookie+'='))?.split('=')[1]
    req.digest=hash(sid||'')
    const email=(await get('SELECT email FROM sessions WHERE digest=? AND expires>UNIX_TIMESTAMP()',req.digest))?.email||''
    const owner=!!email&&email===(demo?'admin@example.com':env.ADMIN_EMAIL.toLowerCase())
    const admin=owner&&(demo||!!(factor&&await get(
      'SELECT 1 FROM admin_grants WHERE digest=? AND factor=? AND expires>UNIX_TIMESTAMP()',req.digest,factor)))
    const needsVerification=owner&&!admin
    const until=email?await expiry(db,email):0
    const owned=!email?new Set():new Set((await all("SELECT slug FROM orders JOIN courses ON courses.id=orders.course WHERE email=? AND state='paid'",email)).map(r=>r.slug))
    const active=until>now()
    const access=c=>admin||owned.has(c.slug)||(active&&c.status==='live')
    const visible=c=>!!c&&(admin||c.status==='live'||(c.status==='offline'&&owned.has(c.slug)))
    const present=c=>({...c,owned:owned.has(c.slug),access:access(c)})
    req.services={
      db,recordAdmin,prepareLesson,viewer:{email,admin,owned,access,visible,present},
      refresh:(id,email,source)=>refreshOrder(db,pay,id,email,source)
    }
    const enabled=sandbox?pay.ready():demo||!!pay
    Object.assign(res.locals,{email,admin,enabled,needsVerification})
    // Only this explicit page model is serialized to the Vue hydration payload.
    req.view=(page,props={})=>{
      req.coursePage={page,email,admin,needsVerification,demo,sandbox,active,until,monthly,enabled,
        canQuery:!!pay?.query,support:env.SUPPORT_EMAIL||env.ADMIN_EMAIL||'demo@example.com',...props}
      return handler(req,res)
    }
    next()
  })
  const login=(req,res,next)=>res.locals.email?next():res.redirect('/login')
  const staff=(req,res,next)=>{
    if(res.locals.admin)return next()
    if(req.method==='GET')return res.redirect(res.locals.needsVerification?'/admin/verify':'/login?admin=1')
    return res.sendStatus(403)
  }
  registerAuth(app,{db,env,demo,cookie,hash,token,limit,now})
  registerAdmin(app,{db,staff,limit,otp,factor,token,hash,cookie})
  registerPages(app,db,login,staff)
  registerRefunds(app,{db,pay,demo,login,staff,limit})
  registerCheckout(app,{db,demo,sandbox,pay,monthly,token,limit,login})

  app.get('/content/:id/:num',handler)
  app.post('/review/:id',staff,handler)
  app.get('/status/:id',login,handler)
  if(pay?.query)app.post('/refresh/:id',login,limit(sandbox?160:45,{keyGenerator:(_,res)=>res.locals.email}),handler)
  app.use((err,req,res,next)=>{
    console.error(err.name,err.code||'',demo&&!sandbox?err.stack:'')
    if(err.status===404)return res.sendStatus(404)
    res.status(500).send('暂时无法处理，请稍后重试或联系站点客服。')
  })
  return app
}
if(import.meta.main){
  const env=process.env
  if(env.DEMO==='1')throw Error('本机体验请使用 npm run demo 或 npm run sandbox')
  const db=await database(),pay=alipay(env)
  const app=site(db,env,pay)
  const server=app.listen(Number(env.PORT||3000),env.HOST||'127.0.0.1',()=>console.log(env.ORIGIN))
  startRecovery(server,db,pay,env)
}
