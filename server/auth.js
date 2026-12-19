import {randomInt} from 'node:crypto'
import nodemailer from 'nodemailer'

export function registerAuth(app,{db,env,demo,cookie,hash,token,limit,now}){
  const {get,run}=db
  const mail=demo?null:nodemailer.createTransport(env.SMTP_URL)
  const options={httpOnly:true,sameSite:'lax',secure:!demo,path:'/'}
  async function signIn(req,res,email){
    const sid=token()
    await run('DELETE FROM sessions WHERE expires<=UNIX_TIMESTAMP() OR digest=?',req.digest)
    await run('DELETE FROM codes WHERE expires<=UNIX_TIMESTAMP()')
    await run('INSERT INTO sessions VALUES(?,?,?)',hash(sid),email,now()+86400)
    const admin=email===(demo?'admin@example.com':env.ADMIN_EMAIL.toLowerCase())
    res.cookie(cookie,sid,{...options,maxAge:86400000}).redirect(req.query.admin==='1'&&admin?'/admin':'/')
  }
  app.get('/login',async (req,res)=>req.view('login',{address:'',adminLogin:req.query.admin==='1'}))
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
    return req.view('login',{address:email,adminLogin:req.query.admin==='1'})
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
}
