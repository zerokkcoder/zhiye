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
    close:(id,tradeNo)=>closeTrade(client(),id,tradeNo),
    ...refundGateway(client)
  }
}

function refundGateway(client){
  const exec=(method,bizContent)=>client().exec(method,{bizContent},{validateSign:true})
  return {
    async refund(order,request){
      const result=await exec('alipay.trade.refund',{
        out_trade_no:order.id,out_request_no:request.id,refund_amount:(request.amount/100).toFixed(2)
      })
      return result.code==='10000'&&result.outTradeNo===order.id&&result.tradeNo===order.provider_id
    },
    async queryRefund(order,request){
      const r=await exec('alipay.trade.fastpay.refund.query',{
        out_trade_no:order.id,out_request_no:request.id
      })
      if(r.code!=='10000')return ['ACQ.REFUND_NOT_EXIST','ACQ.TRADE_NOT_EXIST'].includes(r.subCode)?'missing':'error'
      if(Object.keys(r).every(k=>['code','msg','traceId'].includes(k)))return 'empty'
      if(r.outTradeNo!==order.id||r.tradeNo!==order.provider_id||r.outRequestNo!==request.id)return 'error'
      if(r.totalAmount!=null&&(!/^\d+(\.\d{1,2})?$/.test(r.totalAmount)||Math.round(Number(r.totalAmount)*100)!==order.amount))return 'error'
      if(r.refundStatus!=='REFUND_SUCCESS')return 'pending'
      if(!/^\d+(\.\d{1,2})?$/.test(r.refundAmount)||Math.round(Number(r.refundAmount)*100)!==request.amount)return 'error'
      return 'success'
    }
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
  const seller=env.ALIPAY_SELLER_ID?.trim()
  if(!/^\d{16}$/.test(env.ALIPAY_APP_ID||'') || !env.ORIGIN?.startsWith('https://'))
    throw Error('检查支付宝应用 ID 和 HTTPS 域名')
  if(seller&&!/^2088\d{12}$/.test(seller))throw Error('请核对商户 PID，未指定时留空')
  const privateKey=env.ALIPAY_PRIVATE_KEY?.trim()
  const alipayPublicKey=env.ALIPAY_PUBLIC_KEY?.trim()
  let app,platform
  try{
    app=createPrivateKey({key:Buffer.from(privateKey,'base64'),type:'pkcs8',format:'der'})
    platform=createPublicKey({key:Buffer.from(alipayPublicKey,'base64'),type:'spki',format:'der'})
    if([app,platform].some(k=>k.asymmetricKeyType!=='rsa'||k.asymmetricKeyDetails.modulusLength!==2048)||
      app.export({type:'pkcs8',format:'der'}).toString('base64')!==privateKey||
      platform.export({type:'spki',format:'der'}).toString('base64')!==alipayPublicKey)
      throw Error()
  }catch{
    throw Error('请检查 ALIPAY_PRIVATE_KEY 和 ALIPAY_PUBLIC_KEY，需为 RSA2 单行 Base64 正文')
  }
  if(platform.equals(createPublicKey(app)))throw Error('支付宝公钥不能填应用公钥')
  const sdk = new AlipaySdk({
    appId:env.ALIPAY_APP_ID, keyType:'PKCS8',
    privateKey,alipayPublicKey
  })
  return {
    query:id=>queryTrade(sdk,id),
    close:(id,tradeNo)=>closeTrade(sdk,id,tradeNo),
    ...refundGateway(()=>sdk),
    async create(id, amount, subject){
      return precreate(sdk,id,amount,subject,env.ORIGIN+'/alipay/notify')
    },
    confirmByQuery:!seller,
    verify(body){
      return body.sign_type==='RSA2' && body.app_id===env.ALIPAY_APP_ID &&
        !!body.sign && !!body.seller_id && (!seller||body.seller_id===seller) && sdk.checkNotifySignV2(body)
    }
  }
}

const statuses=['TRADE_SUCCESS','TRADE_FINISHED','TRADE_CLOSED','WAIT_BUYER_PAY']
export async function audit(db,source,outcome,row={},gateway=null,after=row.state,paymentTime=null){
  await db.run(`INSERT INTO payment_events(occurred,order_id,source,gateway,outcome,prior_state,final_state,payment_time)
    VALUES(UNIX_TIMESTAMP(),?,?,?,?,?,?,?)`,row.id??null,source,statuses.includes(gateway)?gateway:null,
    outcome,row.state??null,after??null,paymentTime)
}

export async function notify(db, pay, body){
  if(!pay || (pay.sandbox&&!['sandbox','test'].includes(db.mode)))return false
  let verified=false
  try{verified=body&&Object.values(body).every(v=>typeof v==='string')&&pay.verify(body)}catch{}
  if(!verified){
    await audit(db,'notify','unverified')
    return false
  }
  try{
    // Without a pinned seller PID, confirm the notification against a signed
    // query made with this merchant's credentials before touching the order.
    if(pay.confirmByQuery){
      const id=body.out_trade_no
      if(!id||!body.trade_no||!/^\d+(\.\d{1,2})?$/.test(body.total_amount)){
        await audit(db,'notify','invalid')
        return false
      }
      const trade=await pay.query(id)
      if(trade.out_trade_no!==id||trade.trade_no!==body.trade_no||
        trade.trade_status!==body.trade_status||Number(trade.total_amount)!==Number(body.total_amount)){
        await audit(db,'notify','unverified')
        return false
      }
    }
    return await settle(db,body,'notify',pay.sandbox===true)
  }
  catch(error){
    await audit(db,'notify','exception')
    throw error
  }
}

export async function refreshOrder(db,pay,id,email,source='manual'){
  if(!pay?.query||!['test',pay.sandbox?'sandbox':'production'].includes(db.mode))return 'error'
  const row=await db.get('SELECT id,state FROM orders WHERE id=? AND email=?',id,email)
  if(!row)return 'missing'
  if(!['pending','failed'].includes(row.state))return 'unchanged'
  try{return await queryOrder(db,pay,row,source)}
  catch(error){
    await audit(db,source,'exception',row)
    throw error
  }
}

async function queryOrder(db,pay,row,source){
  const body=await pay.query(row.id)
  if(body.gateway||body.out_trade_no!==row.id){
    const result=['not_found','waiting'].includes(body.gateway)?body.gateway:'error'
    await audit(db,source,result,row)
    return result
  }
  if(!await settle(db,body,source))return 'error'
  if(body.trade_status!=='WAIT_BUYER_PAY')return 'checked'
  // Only a verified, still-unpaid trade with an expired local code can be closed.
  // Do not hold a database lock while waiting on Alipay.
  if(pay.close&&await db.get(`SELECT o.id FROM orders o JOIN checkouts k ON k.order_id=o.id
    WHERE o.id=? AND o.state='pending' AND k.valid_until>0 AND k.valid_until<=UNIX_TIMESTAMP()
    AND k.lease_until=0`,row.id)){
    if(!await pay.close(row.id,body.trade_no)){
      await audit(db,source,'close_failed',row)
      return 'error'
    }
    await db.transaction(async tx=>{
      const result=await tx.run(`UPDATE orders o LEFT JOIN payment_checks p ON p.order_id=o.id
        SET o.state='closed',o.provider_id=?,p.next_at=NULL
        WHERE o.id=? AND o.state='pending' AND (o.provider_id IS NULL OR o.provider_id=?)`,
        body.trade_no,row.id,body.trade_no)
      if(result.affectedRows)await audit(tx,source,'closed',{id:row.id,state:'pending'},'TRADE_CLOSED','closed')
    })
    return 'checked'
  }
  return 'waiting'
}

async function settle(db,body,source,receipt=false){
  return db.transaction(async tx=>{
    const row=await tx.get('SELECT * FROM orders WHERE id=? FOR UPDATE',body.out_trade_no??null)
    async function reject(reason){
      await audit(tx,source,reason,row,body.trade_status)
      return false
    }
    if(!row||row.id!==body.out_trade_no)return reject('unknown_order')
    if(!statuses.includes(body.trade_status)||!body.trade_no)return reject('invalid')
    if(!/^\d+(\.\d{1,2})?$/.test(body.total_amount)||row.amount!==Math.round(Number(body.total_amount)*100))
      return reject('amount_mismatch')
    if(row.provider_id && row.provider_id!==body.trade_no)return reject('trade_mismatch')
    const refund=body.refund_fee||'0'
    if(!/^\d+(\.\d{1,2})?$/.test(refund)||Math.round(Number(refund)*100)>row.amount)return reject('invalid')
    const fullRefund=Math.round(Number(refund)*100)===row.amount
    const open=['pending','failed'].includes(row.state)
    const credit=['TRADE_SUCCESS','TRADE_FINISHED'].includes(body.trade_status)&&open&&!fullRefund
    // TRADE_CLOSED may mean an unpaid timeout or a full refund after payment.
    // Never grant access again on a delayed success after a terminal notification.
    if(fullRefund||(body.trade_status==='TRADE_CLOSED'&&(row.paid||body.gmt_payment))){
      await tx.run("UPDATE orders SET state='refunded',provider_id=? WHERE id=?",body.trade_no,row.id)
      await tx.run("UPDATE refunds SET state='superseded',updated=UNIX_TIMESTAMP() WHERE active_order=? AND state='requested'",row.id)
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
    const after=await tx.get('SELECT state FROM orders WHERE id=?',row.id)
    const timestamp=credit&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(body.gmt_payment)
      ?Date.parse(body.gmt_payment.replace(' ','T')+'+08:00')/1000:null
    await audit(tx,source,credit?'credited':after.state===row.state?'unchanged':'updated',
      row,body.trade_status,after.state,Number.isFinite(timestamp)?timestamp:null)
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
