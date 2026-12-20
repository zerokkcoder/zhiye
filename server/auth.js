import {returnPath} from '../components/links.js'
import {randomInt} from 'node:crypto'
import nodemailer from 'nodemailer'

import {hash,token,now} from './runtime.js'
import {reject,sessionCookie} from './http.js'

const address=value=>typeof value==='string'?value.trim().toLowerCase():''
const valid=email=>email.length<=200&&/^[-a-z0-9_.+]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)&&!email.endsWith('@example.com')
export async function login({env,db,allowed,query,body}){
  const adminLogin=query.admin==='1'
  const returnTo=adminLogin?'/':returnPath(query.returnTo)
  if(!body)return {address:'',adminLogin,returnTo}
  const email=address(body.email)
  if(!valid(email))reject(400,'请使用可接收验证码的真实邮箱')
  if(!allowed('address',email,3))reject(429)
  const mail=nodemailer.createTransport(env.SMTP_URL)
  await db.prisma.code.deleteMany({where:{expires:{lte:BigInt(now())}}})
  const previous=await db.prisma.code.findUnique({where:{email},select:{digest:true}})
  let code
  do{code=String(randomInt(100000,1000000))}while(hash(code)===previous?.digest)
  const data={digest:hash(code),expires:BigInt(now()+600),attempts:0}
  await db.prisma.code.upsert({where:{email},create:{email,...data},update:data})
  try{
    await mail.sendMail({from:env.MAIL_FROM,to:email,subject:'拾页登录验证码',text:'验证码为 '+code+'，10 分钟内有效，请勿转发。'})
  }catch{
    await db.run('DELETE FROM codes WHERE email=? AND digest=?',email,hash(code))
    return reject(503,'验证码发送失败，请稍后重新获取。')
  }
  return {address:email,adminLogin,returnTo}
}

export async function verify({res,db,env,viewer,query,body}){
  const email=address(body?.email),code=body?.code
  if(!valid(email)||typeof code!=='string'||!/^\d{6}$/.test(code))return reject(400)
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
    if(viewer.email)await tx.run('DELETE FROM sessions WHERE digest=?',viewer.digest)
    await tx.prisma.session.create({data:{digest:hash(sid),email,expires:BigInt(now()+86400)}})
    return true
  })
  if(!ok)return reject(403,'验证码错误或已过期，请返回重试')
  const admin=email===env.ADMIN_EMAIL.toLowerCase()
  sessionCookie(res,sid,86400)
  res.redirect(302,query.admin==='1'?(admin?'/admin':'/'):returnPath(query.returnTo))
}

export async function logout({db,res,viewer}){
  await db.run('DELETE FROM sessions WHERE digest=?',viewer.digest)
  sessionCookie(res,'',0)
  res.redirect(302,'/')
}
