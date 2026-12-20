import {Secret,TOTP} from 'otpauth'
import QRCode from 'qrcode'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {dirname} from 'node:path'

function authenticator(email,secret){
  return new TOTP({issuer:'拾页',label:email,secret,algorithm:'SHA1',digits:6,period:30})
}

export function adminFactor(env){
  if(!env.ADMIN_TOTP_FILE)return null
  let email,secret
  try{
    const data=JSON.parse(readFileSync(env.ADMIN_TOTP_FILE,'utf8'))
    email=data.email
    secret=data.secret
  }catch{throw Error('请检查 ADMIN_TOTP_FILE 是否存在、可读且格式正确')}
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
