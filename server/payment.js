import { AlipaySdk } from 'alipay-sdk'
import { readFileSync } from 'node:fs'
import {parseEnv} from 'node:util'
import {createPublicKey,createPrivateKey} from 'node:crypto'

export function sandboxClient(){
  const {APP_ID,ALIPAY_PUBLIC_KEY}=parseEnv(readFileSync('private/sandbox/config.env','utf8'))
  if(!/^\d{16}$/.test(APP_ID||'')||!ALIPAY_PUBLIC_KEY)throw Error('请填写沙箱 APPID 和支付宝公钥')
  const privateKey=readFileSync('private/sandbox/app-private.pem','ascii')
  const pub=createPublicKey({key:Buffer.from(ALIPAY_PUBLIC_KEY,'base64'),type:'spki',format:'der'})
  if(pub.asymmetricKeyType!=='rsa'||pub.equals(createPublicKey(createPrivateKey(privateKey))))
    throw Error('请填写支付宝公钥，不能使用应用公钥')
  return new AlipaySdk({appId:APP_ID,keyType:'PKCS8',privateKey,
    alipayPublicKey:ALIPAY_PUBLIC_KEY,
    gateway:'https://openapi-sandbox.dl.alipaydev.com/gateway.do'})
}

export function sandboxPay(client=sandboxClient,notifyUrl){
  if(notifyUrl&&!/^https:\/\/[a-z0-9.-]+\/alipay\/notify$/.test(notifyUrl))throw Error('沙箱回调地址无效')
  return {
    sandbox:true,
    notifyUrl,
    ready(){try{client();return true}catch{return false}},
    async create(id,amount,subject){
      return precreate(client(),id,amount,subject,notifyUrl)
    },
    verify(body){
      if(!notifyUrl||body.sign_type!=='RSA2'||!body.sign||!body.seller_id)return false
      const sdk=client()
      return body.app_id===sdk.config.appId && sdk.checkNotifySignV2(body)
    },
    query:id=>queryTrade(client(),id),
    close:(id,tradeNo)=>closeTrade(client(),id,tradeNo)
  }
}

async function queryTrade(sdk,id){
  const r=await sdk.exec('alipay.trade.query',{bizContent:{out_trade_no:id}},{validateSign:true})
  if(r.subCode==='ACQ.TRADE_NOT_EXIST')return {gateway:'not_found'}
  if(r.code!=='10000'||r.outTradeNo!==id||!r.tradeNo)return {gateway:'error'}
  return {out_trade_no:id,trade_no:r.tradeNo,total_amount:r.totalAmount,trade_status:r.tradeStatus,
    gmt_payment:r.sendPayDate}
}

async function closeTrade(sdk,id,tradeNo){
  const r=await sdk.exec('alipay.trade.close',{bizContent:{out_trade_no:id}},{validateSign:true})
  return r.code==='10000'&&r.outTradeNo===id&&r.tradeNo===tradeNo
}

async function precreate(sdk,id,amount,subject,notifyUrl){
  const result=await sdk.exec('alipay.trade.precreate',{
    ...(notifyUrl?{notifyUrl}:{}),
    bizContent:{out_trade_no:id,total_amount:(amount/100).toFixed(2),subject,
      product_code:'FACE_TO_FACE_PAYMENT',timeout_express:'15m'}
  },{validateSign:true})
  if(result.code!=='10000'||result.outTradeNo!==id||!result.qrCode)
    throw Error('支付宝预下单失败 '+result.code)
  return result.qrCode
}

export function alipay(env) {
  if(env.PAYMENT !== 'alipay') return null
  if(!env.ALIPAY_APP_ID || !env.ALIPAY_SELLER_ID || !env.ORIGIN?.startsWith('https://'))
    throw Error('检查支付宝应用、卖家 ID 和 HTTPS 域名')
  const alipayPublicKey=readFileSync(env.ALIPAY_PUBLIC_FILE,'ascii').trim()
  if(!alipayPublicKey)throw Error('支付宝验签公钥不能为空')
  const sdk = new AlipaySdk({
    appId:env.ALIPAY_APP_ID, keyType:'PKCS8',
    privateKey:readFileSync(env.ALIPAY_PRIVATE_FILE,'ascii'),
    alipayPublicKey
  })
  return {
    query:id=>queryTrade(sdk,id),
    close:(id,tradeNo)=>closeTrade(sdk,id,tradeNo),
    async create(id, amount, subject){
      return precreate(sdk,id,amount,subject,env.ORIGIN+'/alipay/notify')
    },
    verify(body){
      return body.sign_type==='RSA2' && body.app_id===env.ALIPAY_APP_ID &&
        body.seller_id===env.ALIPAY_SELLER_ID && sdk.checkNotifySignV2(body)
    }
  }
}

export async function notify(db, pay, body){
  if(!pay || (pay.sandbox&&!['sandbox','test'].includes(db.mode)) ||
    !body || Object.values(body).some(v=>typeof v!=='string') ||
    !pay.verify(body)) return false
  return settle(db,body,pay.sandbox===true)
}

export async function refreshOrder(db,pay,id,email){
  if(!pay?.query||!['test',pay.sandbox?'sandbox':'production'].includes(db.mode))return 'error'
  const row=await db.get('SELECT id,state FROM orders WHERE id=? AND email=?',id,email)
  if(!row)return 'missing'
  if(!['pending','failed'].includes(row.state))return 'unchanged'
  const body=await pay.query(row.id)
  if(body.gateway)return body.gateway
  if(body.out_trade_no!==row.id||!await settle(db,body))return 'error'
  if(body.trade_status!=='WAIT_BUYER_PAY')return 'checked'
  // Only a verified, still-unpaid trade with an expired local code can be closed.
  // Do not hold a database lock while waiting on Alipay.
  if(pay.close&&await db.get(`SELECT o.id FROM orders o JOIN checkouts k ON k.order_id=o.id
    WHERE o.id=? AND o.state='pending' AND k.valid_until>0 AND k.valid_until<=UNIX_TIMESTAMP()
    AND k.lease_until=0`,row.id)){
    if(!await pay.close(row.id,body.trade_no))return 'error'
    await db.run(`UPDATE orders o LEFT JOIN payment_checks p ON p.order_id=o.id
      SET o.state='closed',o.provider_id=?,p.next_at=NULL
      WHERE o.id=? AND o.state='pending' AND (o.provider_id IS NULL OR o.provider_id=?)`,
      body.trade_no,row.id,body.trade_no)
    return 'checked'
  }
  return 'waiting'
}

async function settle(db,body,receipt=false){
  if(!['TRADE_SUCCESS','TRADE_FINISHED','TRADE_CLOSED','WAIT_BUYER_PAY'].includes(body.trade_status))return false
  if(!body.trade_no || !body.out_trade_no || !/^\d+(\.\d{1,2})?$/.test(body.total_amount)) return false
  return db.transaction(async tx=>{
    const row=await tx.get('SELECT * FROM orders WHERE id=? FOR UPDATE',body.out_trade_no)
    if(!row||row.id!==body.out_trade_no||row.amount!==Math.round(Number(body.total_amount)*100)
      ||(row.provider_id && row.provider_id!==body.trade_no))return false
    const refund=body.refund_fee||'0'
    if(!/^\d+(\.\d{1,2})?$/.test(refund)||Math.round(Number(refund)*100)>row.amount)return false
    const fullRefund=Math.round(Number(refund)*100)===row.amount
    const open=['pending','failed'].includes(row.state)
    const credit=['TRADE_SUCCESS','TRADE_FINISHED'].includes(body.trade_status)&&open&&!fullRefund
    // TRADE_CLOSED may mean an unpaid timeout or a full refund after payment.
    // Never grant access again on a delayed success after a terminal notification.
    if(fullRefund||(body.trade_status==='TRADE_CLOSED'&&(row.paid||body.gmt_payment))){
      await tx.run("UPDATE orders SET state='refunded',provider_id=? WHERE id=?",body.trade_no,row.id)
    }else if(body.trade_status==='TRADE_CLOSED'&&open){
      await tx.run("UPDATE orders SET state='closed',provider_id=? WHERE id=?",body.trade_no,row.id)
    }else if(credit){
      await tx.run("UPDATE orders SET state='paid',paid=UNIX_TIMESTAMP(),provider_id=? WHERE id=?",body.trade_no,row.id)
    }else if(body.trade_status==='WAIT_BUYER_PAY'&&open){
      await tx.run("UPDATE orders SET state='pending',provider_id=? WHERE id=?",body.trade_no,row.id)
    }
    if(credit||fullRefund||body.trade_status==='TRADE_CLOSED'){
      await tx.run('UPDATE payment_checks SET next_at=NULL WHERE order_id=?',row.id)
    }
    if(receipt)await tx.run(`INSERT INTO receipts(order_id,trade_status,received,first_credit)
      VALUES(?,?,UNIX_TIMESTAMP(),?) ON DUPLICATE KEY UPDATE deliveries=deliveries+1`,
      row.id,body.trade_status,Number(credit))
    return true
  })
}

export async function expiry(db,email){
  return (await db.all("SELECT paid FROM orders WHERE email=? AND course IS NULL AND state='paid' ORDER BY paid",email))
    .reduce((until,o)=>Math.max(until,o.paid)+30*86400,0)
}
