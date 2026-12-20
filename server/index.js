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
import next from 'next'
import {content,review,refresh,status} from './actions.js'
import {database} from './db.js'
import {startRecovery} from './recovery.js'
import {alipay,notify,expiry,refreshOrder} from './payment.js'

const hash=s=>createHash('sha256').update(s).digest('hex')
const token=()=>randomBytes(24).toString('hex')
const limit=(n,options={})=>rateLimit({windowMs:600000,limit:n,message:'请求频繁，请稍后再试',...options})
const now=()=>Math.floor(Date.now()/1000)
let frontend
async function renderer(){
  if(!frontend){
    const app=next({dev:process.argv.includes('--dev')})
    frontend=app.prepare().then(()=>app)
  }
  return frontend
}
export async function closeRenderer(){
  if(frontend)await (await frontend).close()
  frontend=undefined
}

export function site(db,env,pay=alipay(env)){
  const {get}=db
  const app=express()
  app.enable('case sensitive routing')
  app.disable('x-powered-by')
  const origin=env.ORIGIN
  const monthly=Number(env.MONTH_PRICE_FEN||4900)
  if(!Number.isSafeInteger(monthly)||monthly<1||monthly>10000000) throw Error('月卡价格无效')
  if(new URL(origin).origin!==origin||!origin.startsWith('https://')||
    !env.ADMIN_EMAIL||!env.SMTP_URL||!env.MAIL_FROM)
    throw Error('检查 ORIGIN、管理员和邮件配置')
  if(env.PROXY==='1')app.set('trust proxy',1)
  app.use((req,res,next)=>{
    req.pageNonce=randomBytes(18).toString('base64')
    next()
  })
  app.use(helmet({referrerPolicy:{policy:'same-origin'},strictTransportSecurity:true,contentSecurityPolicy:{directives:{
    'script-src':["'self'",req=>"'nonce-"+req.pageNonce+"'"],
    'upgrade-insecure-requests':[], 'frame-src':["'self'"],'frame-ancestors':["'self'"]
  }}}))
  app.use('/static',express.static('public',{index:false,fallthrough:false}))
  app.get('/_next/*path',async(req,res)=>{
    if(!req.path.startsWith('/_next/static/')&&!process.argv.includes('--dev'))return res.sendStatus(404)
    const handler=(await renderer()).getRequestHandler()
    return handler(req,res)
  })
  app.use(express.urlencoded({extended:false,limit:'32kb'}))
  app.post('/alipay/notify',async(req,res)=>{
    res.type('text/plain')
    try{if(await notify(db,pay,req.body))return res.send('success')}
    catch{console.error('支付宝通知校验失败')}
    res.status(400).send('failure')
  })
  const cookie='__Host-sid'
  const otp=adminFactor(env)
  const factor=otp?hash(otp.secret.base32):null
  app.use(async (req,res,next)=>{
    res.set('Cache-Control','private, no-store')
    if(req.headers.host!==new URL(origin).host || (req.method==='POST'&&req.headers.origin!==origin))
      return res.sendStatus(403)
    const sid=(req.headers.cookie||'').split('; ').find(x=>x.startsWith(cookie+'='))?.split('=')[1]
    req.digest=hash(sid||'')
    const email=(await get('SELECT email FROM sessions WHERE digest=? AND expires>UNIX_TIMESTAMP()',req.digest))?.email||''
    const owner=!!email&&email===env.ADMIN_EMAIL.toLowerCase()
    const admin=owner&&!!(factor&&await get(
      'SELECT 1 FROM admin_grants WHERE digest=? AND factor=? AND expires>UNIX_TIMESTAMP()',req.digest,factor))
    const needsVerification=owner&&!admin
    const until=email?await expiry(db,email):0
    const owned=new Set(email?(await db.prisma.course.findMany({
      where:{orders:{some:{email,state:'paid'}}},select:{slug:true}
    })).map(c=>c.slug):[])
    const active=until>now()
    const access=c=>admin||owned.has(c.slug)||(active&&c.status==='live')
    const visible=c=>!!c&&(admin||c.status==='live'||(c.status==='offline'&&owned.has(c.slug)))
    const present=c=>({...c,owned:owned.has(c.slug),access:access(c)})
    req.services={
      db,recordAdmin,prepareLesson,viewer:{email,admin,owned,access,visible,present},
      refresh:(id,email,source)=>refreshOrder(db,pay,id,email,source)
    }
    const enabled=!!pay
    Object.assign(res.locals,{email,admin,enabled,needsVerification})
    // Only this explicit page model is serialized to the Next.js hydration payload.
    req.view=async(page,props={})=>{
      req.coursePage={page,email,admin,needsVerification,active,until,monthly,enabled,
        canQuery:!!pay?.query,support:env.SUPPORT_EMAIL||env.ADMIN_EMAIL,...props}
      return (await renderer()).getRequestHandler()(req,res)
    }
    next()
  })
  const login=(req,res,next)=>res.locals.email?next():res.redirect('/login')
  const staff=(req,res,next)=>{
    if(res.locals.admin)return next()
    if(req.method==='GET')return res.redirect(res.locals.needsVerification?'/admin/verify':'/login?admin=1')
    return res.sendStatus(403)
  }
  registerAuth(app,{db,env,cookie,hash,token,limit,now})
  registerAdmin(app,{db,staff,limit,otp,factor,token,hash,cookie})
  registerPages(app,db,login,staff)
  registerRefunds(app,{db,pay,login,staff,limit})
  registerCheckout(app,{db,pay,monthly,token,limit,login})

  app.get('/content/:id/:num',content)
  app.post('/review/:id',staff,review)
  app.get('/status/:id',login,status)
  if(pay?.query)app.post('/refresh/:id',login,limit(45,{keyGenerator:(_,res)=>res.locals.email}),refresh)
  app.use((err,req,res,next)=>{
    console.error(err.name,err.code||'')
    if(err.status===404)return res.sendStatus(404)
    res.status(500).send('暂时无法处理，请稍后重试或联系站点客服。')
  })
  return app
}
if(import.meta.main){
  const env=process.env
  await renderer()
  const db=await database(),pay=alipay(env)
  const app=site(db,env,pay)
  const server=app.listen(Number(env.PORT||3000),env.HOST||'127.0.0.1',()=>console.log(env.ORIGIN))
  startRecovery(server,db,pay,env)
}
