import {randomInt} from 'node:crypto'
import nodemailer from 'nodemailer'

export function registerAuth(app,{db,env,demo,cookie,hash,token,limit,now}){
  const {run}=db
  const demoAccounts=['admin@example.com','student@example.com']
  const address=value=>typeof value==='string'?value.trim().toLowerCase():''
  const valid=email=>email.length<=200&&/^[-a-z0-9_.+]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)&&!demoAccounts.includes(email)
  const mail=demo?null:nodemailer.createTransport(env.SMTP_URL)
  const options={httpOnly:true,sameSite:'lax',secure:!demo,path:'/'}
  async function signIn(req,res,email,code){
    const sid=token()
    await run('DELETE FROM sessions WHERE expires<=UNIX_TIMESTAMP()')
    const ok=await db.transaction(async tx=>{
      if(!demo){
        const row=await tx.get('SELECT digest FROM codes WHERE email=? AND attempts<5 AND expires>UNIX_TIMESTAMP() FOR UPDATE',email)
        if(!row)return false
        if(row.digest!==hash(code)){
          await tx.run('UPDATE codes SET attempts=attempts+1 WHERE email=?',email)
          return false
        }
        await tx.run('DELETE FROM codes WHERE email=?',email)
      }
      if(res.locals.email)await tx.run('DELETE FROM sessions WHERE digest=?',req.digest)
      await tx.run('INSERT INTO sessions VALUES(?,?,?)',hash(sid),email,now()+86400)
      return true
    })
    if(!ok)return res.status(403).send('验证码错误或已过期，请返回重试')
    const admin=email===(demo?'admin@example.com':env.ADMIN_EMAIL.toLowerCase())
    res.cookie(cookie,sid,{...options,maxAge:86400000}).redirect(req.query.admin==='1'&&admin?'/admin':'/')
  }
  app.get('/login',async (req,res)=>req.view('login',{address:'',adminLogin:req.query.admin==='1'}))
  app.post('/login',limit(10),async (req,res,next)=>{
    const email=address(req.body?.email)
    if(demo){
      if(!demoAccounts.includes(email))return res.sendStatus(400)
      return signIn(req,res,email)
    }
    if(!valid(email))return res.status(400).send('请使用可接收验证码的真实邮箱')
    req.address=email
    next()
  },limit(3,{keyGenerator:req=>req.address}),async (req,res)=>{
    const email=req.address
    await run('DELETE FROM codes WHERE expires<=UNIX_TIMESTAMP()')
    const previous=await db.get('SELECT digest FROM codes WHERE email=?',email)
    let code
    do{code=String(randomInt(100000,1000000))}while(hash(code)===previous?.digest)
    await run('REPLACE INTO codes VALUES(?,?,?,0)',email,hash(code),now()+600)
    try{
      await mail.sendMail({from:env.MAIL_FROM,to:email,subject:'知页登录验证码',text:'验证码为 '+code+'，10 分钟内有效，请勿转发。'})
    }catch{
      await run('DELETE FROM codes WHERE email=? AND digest=?',email,hash(code))
      return res.status(503).send('验证码发送失败，请稍后重新获取。')
    }
    return req.view('login',{address:email,adminLogin:req.query.admin==='1'})
  })
  app.post('/verify',limit(12),async (req,res)=>{
    const email=address(req.body?.email),code=req.body?.code
    if(demo||!valid(email)||typeof code!=='string'||!/^\d{6}$/.test(code))return res.sendStatus(400)
    await signIn(req,res,email,code)
  })
  app.post('/logout',async (req,res)=>{
    await run('DELETE FROM sessions WHERE digest=?',req.digest)
    res.clearCookie(cookie,options).redirect('/')
  })
}
