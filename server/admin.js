import {Secret,TOTP} from 'otpauth'
import QRCode from 'qrcode'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {dirname} from 'node:path'

function authenticator(email,secret){
  return new TOTP({issuer:'知页',label:email,secret,algorithm:'SHA1',digits:6,period:30})
}

export function adminFactor(env){
  if(!env.ADMIN_TOTP_FILE)return null
  const {email,secret}=JSON.parse(readFileSync(env.ADMIN_TOTP_FILE,'utf8'))
  if(email!==env.ADMIN_EMAIL.toLowerCase()||!(/^[A-Z2-7]{32}$/).test(secret))
    throw Error('请核对管理员邮箱与验证器密钥文件')
  return authenticator(email,secret)
}

if(import.meta.main){
  const file=process.env.ADMIN_TOTP_FILE,email=process.env.ADMIN_EMAIL?.toLowerCase()
  if(!file||!email)throw Error('请先配置 ADMIN_EMAIL 和 ADMIN_TOTP_FILE')
  const secret=new Secret({size:20}).base32
  const png=await QRCode.toBuffer(authenticator(email,secret).toString(),{width:360})
  mkdirSync(dirname(file),{recursive:true,mode:0o700})
  writeFileSync(file,JSON.stringify({email,secret}),{flag:'wx',mode:0o600})
  writeFileSync(file+'.png',png,{flag:'wx',mode:0o600})
  console.log('请通过验证器扫描私有目录中密钥文件同名的 .png，绑定后移除二维码。')
}

export async function recordAdmin(tx,actor,action,target,detail=''){
  await tx.run(`INSERT INTO admin_events(occurred,actor,action,target,detail)
    VALUES(UNIX_TIMESTAMP(),?,?,?,?)`,actor,action,target,detail)
}

export function registerAdmin(app,{db,staff,limit,otp,factor,token,hash,cookie}){
  app.get('/admin/verify',(req,res)=>{
    if(res.locals.admin)return res.redirect('/admin')
    if(!res.locals.needsVerification)return res.redirect('/login?admin=1')
    return req.view('verifyAdmin',{configured:!!otp})
  })
  app.post('/admin/verify',limit(12),async(req,res)=>{
    if(!res.locals.needsVerification||!otp)return res.sendStatus(403)
    const email=res.locals.email,code=req.body?.code
    if(typeof code!=='string'||!/^\d{6}$/.test(code))return res.sendStatus(400)
    const sid=token()
    const result=await db.transaction(async tx=>{
      const session=await tx.get(`SELECT expires,UNIX_TIMESTAMP() AS clock FROM sessions
        WHERE digest=? AND email=? AND expires>UNIX_TIMESTAMP() FOR UPDATE`,req.digest,email)
      if(!session)return null
      const now=session.clock
      await tx.run('INSERT INTO admin_totp(email) VALUES(?) ON DUPLICATE KEY UPDATE email=email',email)
      const state=await tx.get('SELECT * FROM admin_totp WHERE email=? FOR UPDATE',email)
      if(state.retry_at>now)return null
      const delta=otp.validate({token:code,timestamp:now*1000,window:1})
      const step=Math.floor(now/30)+delta
      if(delta===null||step<=state.last_step){
        const count=state.failures+1
        await tx.run('UPDATE admin_totp SET failures=?,retry_at=? WHERE email=?',
          count>=5?0:count,count>=5?now+300:0,email)
        await recordAdmin(tx,email,'denied','后台')
        return null
      }
      await tx.run('UPDATE admin_totp SET last_step=?,failures=0,retry_at=0 WHERE email=?',step,email)
      await tx.run('DELETE FROM sessions WHERE digest=?',req.digest)
      await tx.run('INSERT INTO sessions VALUES(?,?,?)',hash(sid),email,session.expires)
      await tx.run('INSERT INTO admin_grants(digest,expires,factor) VALUES(?,?,?)',
        hash(sid),Math.min(session.expires,now+1800),factor)
      await recordAdmin(tx,email,'verified','后台')
      return session.expires-now
    })
    if(!result)return req.view('verifyAdmin',{configured:true,failed:true})
    res.cookie(cookie,sid,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:result*1000}).redirect(303,'/admin')
  })
  // A separate reference keeps both session cookies and their stored digests out of HTML.
  app.get('/admin/security',staff,async req=>{
    const page=/^[1-9]\d{0,5}$/.test(req.query.page)?Number(req.query.page):1
    const offset=(page-1)*50
    const sessions=await db.all(`SELECT SHA2(s.digest,256) AS ref,s.email,s.expires,
      s.digest=? AS current_session,g.expires AS verified_until
      FROM sessions s LEFT JOIN admin_grants g ON g.digest=s.digest
      WHERE s.expires>UNIX_TIMESTAMP() ORDER BY s.expires DESC,s.digest LIMIT 51 OFFSET ${offset}`,req.digest)
    const events=await db.all(`SELECT id,occurred,actor,action,target,detail FROM admin_events
      ORDER BY id DESC LIMIT 51 OFFSET ${offset}`)
    return req.view('security',{sessions:sessions.slice(0,50),events:events.slice(0,50),
      number:page,more:events.length>50||sessions.length>50})
  })
  app.post('/admin/revoke/:ref',staff,async(req,res)=>{
    const ref=req.params.ref
    if(!/^[a-f0-9]{64}$/.test(ref))return res.sendStatus(400)
    const target=await db.get('SELECT digest,email FROM sessions WHERE SHA2(digest,256)=?',ref)
    if(!target)return res.sendStatus(404)
    await db.transaction(async tx=>{
      const deleted=await tx.run('DELETE FROM sessions WHERE digest=?',target.digest)
      if(deleted.affectedRows)await recordAdmin(tx,res.locals.email,'revoke',ref.slice(0,12),target.email)
    })
    res.redirect(303,target.digest===req.digest?'/login?admin=1':'/admin/security')
  })
}
