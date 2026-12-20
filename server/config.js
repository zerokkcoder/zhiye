import {isIP} from 'node:net'

export function originFor(env){
  let url
  try{url=new URL(env.ORIGIN)}catch{}
  if(!url||url.protocol!=='https:'||url.origin!==env.ORIGIN)
    throw Error('ORIGIN 必须是规范 HTTPS 地址，不带路径、尾斜杠、账号或参数')
  if(env.PAYMENT==='alipay'&&(isIP(url.hostname)||!url.hostname.includes('.')||
    !url.hostname.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||
    /(?:^|\.)(localhost|local|invalid|example|test|example\.(com|net|org))$/.test(url.hostname)))
    throw Error('启用收款需要正式域名 ORIGIN')
  if(env.ALIPAY_NOTIFY_URL&&env.ALIPAY_NOTIFY_URL!==url.origin+'/alipay/notify')
    throw Error('ALIPAY_NOTIFY_URL 与正式回调地址不一致')
  return url
}

export function settings(env){
  const {host}=originFor(env)
  if(!['0','1'].includes(env.PROXY??'0'))throw Error('PROXY 仅支持 0 或 1')
  if(!['on','off'].includes(env.PAYMENT_RECOVERY??'on'))throw Error('PAYMENT_RECOVERY 只允许 on 或 off')
  if(env.HOST&&env.HOST!=='127.0.0.1')throw Error('HOST 只允许 127.0.0.1')
  if(env.PORT&&(!/^\d+$/.test(env.PORT)||+env.PORT<1||+env.PORT>65535))throw Error('PORT 无效')
  const monthly=Number(env.MONTH_PRICE_FEN||4900)
  if(!Number.isSafeInteger(monthly)||monthly<1||monthly>10000000)throw Error('月卡价格无效')
  let smtp
  try{smtp=new URL(env.SMTP_URL)}catch{}
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env.ADMIN_EMAIL||'')||!env.MAIL_FROM?.trim()||
    !smtp?.hostname||!['smtp:','smtps:'].includes(smtp.protocol))throw Error('请检查管理员和邮件配置')
  const support=env.SUPPORT_EMAIL?.trim()||''
  if(support&&!/^[-a-z0-9_.+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(support))throw Error('请检查 SUPPORT_EMAIL')
  if(env.PAYMENT==='alipay'&&!support)throw Error('启用收款请填写公开客服邮箱 SUPPORT_EMAIL')
  return {host,monthly,support}
}
