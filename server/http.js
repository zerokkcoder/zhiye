import {loginUrl} from '../components/links.js'
import {randomBytes} from 'node:crypto'
import {isIP} from 'node:net'
import {STATUS_CODES} from 'node:http'
import {runtime,hash,now} from './runtime.js'
import {expiry,notify} from './payment.js'

class RequestError extends Error{
  constructor(status,message){
    super(message||STATUS_CODES[status])
    this.status=status
  }
}
export function reject(status,message){throw new RequestError(status,message)}
export function sessionCookie(res,sid,seconds){
  res.setHeader('Set-Cookie','__Host-sid='+sid+'; Max-Age='+seconds+'; Path=/; HttpOnly; Secure; SameSite=Lax')
}
export function redirect(destination,statusCode=302){return {redirect:{destination,statusCode}}}

export function clientIP(req,{env,host}){
  const headers=req.headers
  if(headers.host!==host)reject(403)
  const peer=req.socket.remoteAddress
  if(env.PROXY!=='1')return peer
  const ip=headers['x-forwarded-for']
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer)||
    headers['x-forwarded-proto']!=='https'||!isIP(ip)||
    (headers['x-forwarded-host']&&headers['x-forwarded-host']!==host))reject(403)
  return ip
}

async function form(req){
  const type=req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if(type!=='application/x-www-form-urlencoded'&&(type||req.headers['transfer-encoding']||+req.headers['content-length']>0))reject(415)
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    if(size>32768)reject(413)
    chunks.push(chunk)
  }
  const body=Object.create(null)
  for(const [key,value] of new URLSearchParams(Buffer.concat(chunks).toString())){
    if(Object.hasOwn(body,key))reject(400)
    body[key]=value
  }
  return body
}

async function viewer(req,{db,env,factor}){
  const digest=hash(req.cookies?.['__Host-sid']||'')
  const email=(await db.get('SELECT email FROM sessions WHERE digest=? AND expires>UNIX_TIMESTAMP()',digest))?.email||''
  const owner=!!email&&email===env.ADMIN_EMAIL.toLowerCase()
  const admin=owner&&!!(factor&&await db.get(
    'SELECT 1 FROM admin_grants WHERE digest=? AND factor=? AND expires>UNIX_TIMESTAMP()',digest,factor))
  const until=email?await expiry(db,email):0
  const owned=new Set(email?(await db.prisma.course.findMany({
    where:{orders:{some:{email,state:'paid'}}},select:{slug:true}
  })).map(c=>c.slug):[])
  const active=until>now()
  const access=c=>admin||owned.has(c.slug)||(active&&c.status==='live')
  const visible=c=>!!c&&(admin||c.status==='live'||(c.status==='offline'&&owned.has(c.slug)))
  const present=c=>({...c,owned:owned.has(c.slug),access:access(c)})
  return {digest,email,admin,needsVerification:owner&&!admin,active,until,owned,access,visible,present}
}

function protect(req,res){
  req.pageNonce=randomBytes(18).toString('base64')
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'nonce-"+req.pageNonce+"'"+
    (process.env.NODE_ENV==='development'?" 'unsafe-eval'":"")+
    "; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'; upgrade-insecure-requests")
}

async function dispatch(ctx,policy,handler){
  const {req,res}=ctx
  protect(req,res)
  try{
    const services=await runtime()
    const {env,db,pay,allowed,monthly}=services
    const ip=clientIP(req,services)
    const post=req.method==='POST'
    if(!policy.methods.includes(req.method))reject(405)
    if(policy.notification){
      if(!pay||req.url.split('?')[0]!=='/alipay/notify')reject(400)
      if(!await notify(db,pay,await form(req)))reject(400)
      res.setHeader('Content-Type','text/plain; charset=utf-8')
      res.end('success')
      return
    }
    if(post&&req.headers.origin!==env.ORIGIN)reject(403)
    const user=await viewer(req,services)
    const {email,admin,needsVerification,active,until}=user
    if(policy.role==='staff'&&!admin){
      if(post)reject(403)
      return redirect(needsVerification?'/admin/verify':'/login?admin=1')
    }
    if(policy.role==='login'&&!email){
      const path=post?'/' : ctx.resolvedUrl?.split('?')[0]
      return redirect(loginUrl(path?.replace(/^\/purchase\/(\d+)$/, '/course/$1')))
    }
    if(post&&policy.limit&&!allowed(policy.name,policy.byEmail?email:ip,policy.limit))reject(429)
    const body=post?await form(req):null
    const result=await handler({...ctx,...services,body,viewer:user})
    if(policy.page&&!result?.redirect){
      const site={page:policy.name,email,admin,needsVerification,active,until,monthly,enabled:!!pay,
        canQuery:!!pay?.query,support:env.SUPPORT_EMAIL||env.ADMIN_EMAIL,...result}
      return {props:{site}}
    }
    return result
  }catch(error){
    if(!(error instanceof RequestError))console.error('请求处理失败',error.name)
    res.statusCode=policy.notification?400:error instanceof RequestError?error.status:500
    res.setHeader('Content-Type','text/plain; charset=utf-8')
    res.end(policy.notification?'failure':error instanceof RequestError?error.message:'暂时无法处理，请稍后重试。')
    if(policy.page)return {props:{}}
  }
}

export function page(name,handler=()=>({}),role,limit){
  const methods=limit?['GET','HEAD','POST']:['GET','HEAD']
  return ctx=>dispatch(ctx,{page:true,name,methods,role,limit},handler)
}

export function api(name,handler,{method='POST',role,limit,byEmail,notification}={}){
  return async(req,res)=>{
    const result=await dispatch({req,res,params:req.query,query:req.query},
      {name,methods:[method],role,limit,byEmail,notification},handler)
    if(!res.writableEnded&&result?.redirect?.destination)res.redirect(result.redirect.statusCode,result.redirect.destination)
  }
}
