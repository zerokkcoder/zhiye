import {token,hash} from './runtime.js'
import {recordAdmin} from './admin.js'
import {redirect,reject,sessionCookie} from './http.js'

export async function verifyAdmin({db,res,viewer,otp,factor,body}){
  if(!body){
    if(viewer.admin)return redirect('/admin')
    if(!viewer.needsVerification)return redirect('/login?admin=1')
    return {configured:!!otp}
  }
  if(!viewer.needsVerification||!otp)return reject(403)
  const email=viewer.email,code=body?.code
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return reject(400)
  const sid=token()
  const result=await db.transaction(async tx=>{
    const session=await tx.get(`SELECT expires,UNIX_TIMESTAMP() AS clock FROM sessions
      WHERE digest=? AND email=? AND expires>UNIX_TIMESTAMP() FOR UPDATE`,viewer.digest,email)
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
    await tx.run('DELETE FROM sessions WHERE digest=?',viewer.digest)
    await tx.run('INSERT INTO sessions VALUES(?,?,?)',hash(sid),email,session.expires)
    await tx.run('INSERT INTO admin_grants(digest,expires,factor) VALUES(?,?,?)',
      hash(sid),Math.min(session.expires,now+1800),factor)
    await recordAdmin(tx,email,'verified','后台')
    return session.expires-now
  })
  if(!result)return {configured:true,failed:true}
  sessionCookie(res,sid,result)
  return redirect('/admin',303)
}

export async function security({db,query,viewer}){
  const page=/^[1-9]\d{0,5}$/.test(query.page)?Number(query.page):1
  const offset=(page-1)*50
  const sessions=await db.all(`SELECT SHA2(s.digest,256) AS ref,s.email,s.expires,
    s.digest=? AS current_session,g.expires AS verified_until
    FROM sessions s LEFT JOIN admin_grants g ON g.digest=s.digest
    WHERE s.expires>UNIX_TIMESTAMP() ORDER BY s.expires DESC,s.digest LIMIT 51 OFFSET ${offset}`,viewer.digest)
  const events=await db.all(`SELECT id,occurred,actor,action,target,detail FROM admin_events
    ORDER BY id DESC LIMIT 51 OFFSET ${offset}`)
  return {sessions:sessions.slice(0,50),events:events.slice(0,50),
    number:page,more:events.length>50||sessions.length>50}
}

export async function revoke({db,res,params,viewer}){
  const ref=params.ref
  if(!/^[a-f0-9]{64}$/.test(ref))return reject(400)
  const target=await db.get('SELECT digest,email FROM sessions WHERE SHA2(digest,256)=?',ref)
  if(!target)return reject(404)
  await db.transaction(async tx=>{
    const deleted=await tx.run('DELETE FROM sessions WHERE digest=?',target.digest)
    if(deleted.affectedRows)await recordAdmin(tx,viewer.email,'revoke',ref.slice(0,12),target.email)
  })
  res.redirect(303,target.digest===viewer.digest?'/login?admin=1':'/admin/security')
}
