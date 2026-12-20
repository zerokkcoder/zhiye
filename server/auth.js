import {randomInt} from 'node:crypto'
import nodemailer from 'nodemailer'

export function registerAuth(app,{db,env,cookie,hash,token,limit,now}){
  const {run}=db
  const address=value=>typeof value==='string'?value.trim().toLowerCase():''
  const valid=email=>email.length<=200&&/^[-a-z0-9_.+]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)&&!email.endsWith('@example.com')
  const mail=nodemailer.createTransport(env.SMTP_URL)
  const options={httpOnly:true,sameSite:'lax',secure:true,path:'/'}
  async function signIn(req,res,email,code){
    const sid=token()
    await db.prisma.session.deleteMany({where:{expires:{lte:BigInt(now())}}})
    const ok=await db.transaction(async tx=>{
      const row=await tx.get('SELECT digest FROM codes WHERE email=? AND attempts<5 AND expires>UNIX_TIMESTAMP() FOR UPDATE',email)
      if(!row)return false
      if(row.digest!==hash(code)){
        await tx.run('UPDATE codes SET attempts=attempts+1 WHERE email=?',email)
        return false
      }
      await tx.run('DELETE FROM codes WHERE email=?',email)
      if(res.locals.email)await tx.run('DELETE FROM sessions WHERE digest=?',req.digest)
      await tx.prisma.session.create({data:{digest:hash(sid),email,expires:BigInt(now()+86400)}})
      return true
    })
    if(!ok)return res.status(403).send('验证码错误或已过期，请返回重试')
    const admin=email===env.ADMIN_EMAIL.toLowerCase()
    res.cookie(cookie,sid,{...options,maxAge:86400000}).redirect(req.query.admin==='1'&&admin?'/admin':'/')
  }
  app.get('/login',async (req,res)=>req.view('login',{address:'',adminLogin:req.query.admin==='1'}))
  app.post('/login',limit(10),async (req,res,next)=>{
    const email=address(req.body?.email)
    if(!valid(email))return res.status(400).send('请使用可接收验证码的真实邮箱')
    req.address=email
    next()
  },limit(3,{keyGenerator:req=>req.address}),async (req,res)=>{
    const email=req.address
    await db.prisma.code.deleteMany({where:{expires:{lte:BigInt(now())}}})
    const previous=await db.prisma.code.findUnique({where:{email},select:{digest:true}})
    let code
    do{code=String(randomInt(100000,1000000))}while(hash(code)===previous?.digest)
    const data={digest:hash(code),expires:BigInt(now()+600),attempts:0}
    await db.prisma.code.upsert({where:{email},create:{email,...data},update:data})
    try{
      await mail.sendMail({from:env.MAIL_FROM,to:email,subject:'拾页登录验证码',text:'验证码为 '+code+'，10 分钟内有效，请勿转发。'})
    }catch{
      await run('DELETE FROM codes WHERE email=? AND digest=?',email,hash(code))
      return res.status(503).send('验证码发送失败，请稍后重新获取。')
    }
    return req.view('login',{address:email,adminLogin:req.query.admin==='1'})
  })
  app.post('/verify',limit(12),async (req,res)=>{
    const email=address(req.body?.email),code=req.body?.code
    if(!valid(email)||typeof code!=='string'||!/^\d{6}$/.test(code))return res.sendStatus(400)
    await signIn(req,res,email,code)
  })
  app.post('/logout',async (req,res)=>{
    await run('DELETE FROM sessions WHERE digest=?',req.digest)
    res.clearCookie(cookie,options).redirect('/')
  })
}
