import {destination} from './destination.js'
import {token} from './runtime.js'
import {redirect,reject} from './http.js'
import {refreshOrder} from './payment.js'
import QRCode from 'qrcode'
import {expiry} from './payment.js'

function productKey(course){
  return course?'course:'+course.slug:'month'
}

async function previousOrderId(db,email,course,slot){
  if(slot?.order_id)return slot.order_id
  // Unlinked orders created before QR storage may still be payable.
  const legacy=await db.get(`SELECT o.id FROM orders o LEFT JOIN courses c ON c.id=o.course
    WHERE o.email=? AND o.state='pending' AND o.created>=UNIX_TIMESTAMP()-7200
    AND ${course?'c.slug=?':'o.course IS NULL'}
    ORDER BY o.created DESC,o.id DESC LIMIT 1`,email,...(course?[course.slug]:[]))
  return legacy?.id
}

async function product(db,item){
  if(item==='month')return null
  if(!/^[1-9]\d*$/.test(item)||Number(item)>2147483647)reject(404)
  return db.get("SELECT id,slug,title,price FROM courses WHERE id=? AND status='live'",item)
}

export async function purchase({db,params,viewer,monthly,query}){
  const item=params.item
  const course=await product(db,item)
  if(course===undefined)reject(404,'该版本已下架，请返回课程广场查看最新课程。')
  if(course&&viewer.owned.has(course.slug))return redirect('/course/'+course.id+'/2')
  const slot=await db.get('SELECT order_id FROM checkouts WHERE email=? AND product=?',viewer.email,productKey(course))
  const previousId=await previousOrderId(db,viewer.email,course,slot)
  const pending=previousId&&await db.get(`SELECT o.id,o.amount,c.title FROM orders o
    LEFT JOIN courses c ON c.id=o.course WHERE o.id=? AND o.email=? AND o.state IN ('pending','failed')`,previousId,viewer.email)
  return {item,title:course?.title??'全站月卡',amount:pending?.amount??course?.price??monthly,
    previous:pending?.id??null,originalTitle:pending?.title??null,changed:query.changed==='1'}
}

// Serialize purchases by buyer and stable product, including different course versions.
// Commit the order before contacting Alipay so callbacks can always find it.
async function reserve(db,{email,course,monthly,renewFrom,token,pay,expectedFen,retryId}){
  const product=productKey(course)
  return db.transaction(async tx=>{
    await tx.run(`INSERT INTO checkouts(email,product) VALUES(?,?)
      ON DUPLICATE KEY UPDATE product=product`,email,product)
    const slot=await tx.get(`SELECT order_id,valid_until,lease_until,UNIX_TIMESTAMP() AS clock
      FROM checkouts WHERE email=? AND product=? FOR UPDATE`,email,product)
    const previousId=await previousOrderId(tx,email,course,slot)
    const previous=previousId&&await tx.get(
      'SELECT id,state,amount,course FROM orders WHERE id=? AND email=? FOR UPDATE',previousId,email)
    if(!slot.order_id&&previous?.state==='paid')return {stale:true}
    if(course){
      const live=await tx.get("SELECT id,title,price FROM courses WHERE id=? AND status='live' LOCK IN SHARE MODE",course.id)
      if(!live)return {conflict:true}
      const paid=await tx.get(`SELECT o.id FROM orders o JOIN courses c ON c.id=o.course
        WHERE o.email=? AND c.slug=? AND o.state='paid' LIMIT 1`,email,course.slug)
      if(paid)return {conflict:true}
      course=live
    }else if(String(await expiry(tx,email))!==renewFrom){
      // A paid month changes the renewal basis. A stale form cannot buy another month.
      return {stale:true}
    }

    let order=['pending','failed'].includes(previous?.state)?previous:null
    // The submitted price is only a consistency check, never the amount to charge.
    if(retryId&&retryId!==order?.id)return {stale:true}
    if(expectedFen!==String(order?.amount??course?.price??monthly))return {changed:true}
    if(order&&(slot.valid_until>slot.clock||slot.lease_until>slot.clock))return {id:order.id}
    if(!order){
      order={id:token().slice(0,32),amount:course?.price??monthly,course:course?.id??null}
      await tx.run('INSERT INTO orders(id,email,course,amount,created) VALUES(?,?,?,?,UNIX_TIMESTAMP())',
        order.id,email,order.course,order.amount)
    }else if(order.state==='failed'){
      await tx.run("UPDATE orders SET state='pending' WHERE id=?",order.id)
    }
    const title=order.course?(await tx.get('SELECT title FROM courses WHERE id=?',order.course)).title:'全站月卡 · 30 天'
    const lease=slot.clock+60
    if(pay?.query)await tx.run(`INSERT INTO payment_checks(order_id,next_at) VALUES(?,?)
      ON DUPLICATE KEY UPDATE next_at=?,attempts=0,last_at=NULL,result=NULL`,order.id,lease,lease)
    await tx.run(`UPDATE checkouts SET order_id=?,qr=NULL,valid_until=?,lease_until=?
      WHERE email=? AND product=?`,order.id,0,lease,email,product)
    return {...order,title,lease}
  })
}

export async function buy({db,pay,monthly,body,params,res,viewer}){
  const {run,get}=db
  if(body?.channel!==undefined)return reject(400,'支付方式已更新，请返回课程页面使用支付宝当面付。')
  if(!pay)return reject(503,'收款暂未开通')
  const item=params.item
  const course=await product(db,item)
  if(course===undefined||course&&viewer.owned.has(course.slug))return reject(409)
  if(pay?.query){
    const previous=await get(`SELECT o.id FROM checkouts k JOIN orders o ON o.id=k.order_id
      WHERE k.email=? AND k.product=? AND o.state IN ('pending','failed')
      AND k.lease_until<=UNIX_TIMESTAMP() AND k.valid_until<=UNIX_TIMESTAMP()`,
      viewer.email,productKey(course))
    if(previous){
      const gateway=await refreshOrder(db,pay,previous.id,viewer.email,'retry').catch(()=>'error')
      if(gateway==='error'||gateway==='waiting')return res.redirect(303,'/checkout/'+previous.id)
      if(gateway==='checked'||gateway==='unchanged')return res.redirect(303,await destination(db,previous.id,viewer.email))
    }
  }
  const order=await reserve(db,{email:viewer.email,course,monthly,
    renewFrom:body?.renewFrom??'0',token,pay,expectedFen:body?.expectedFen,retryId:body?.retryId})
  if(order.changed)return res.redirect(303,'/purchase/'+item+'?changed=1')
  if(order.conflict)return reject(409)
  if(order.stale)return res.redirect(303,'/mine')

  // Only the lease owner calls the gateway. Retries use the same out_trade_no.
  if(order.lease){
    let qr
    try{qr=await pay.create(order.id,order.amount,order.title)}
    catch{
      await db.transaction(async tx=>{
        const released=await tx.run('UPDATE checkouts SET lease_until=0 WHERE order_id=? AND lease_until=?',order.id,order.lease)
        if(released.affectedRows)await tx.run(`UPDATE orders SET state='failed'
          WHERE id=? AND state='pending' AND provider_id IS NULL`,order.id)
      })
      return reject(502,'暂时无法生成付款码。已付款请在我的学习中查单，未付款可返回重试原订单。')
    }
    await run(`UPDATE checkouts SET qr=?,valid_until=UNIX_TIMESTAMP()+900,lease_until=0
      WHERE order_id=? AND lease_until=?`,qr,order.id,order.lease)
  }
  res.redirect(303,'/checkout/'+order.id)
}

export async function checkout({db,pay,params,viewer}){
  const row=await db.get(`SELECT o.id,o.state,o.amount,o.course,c.title,live.id AS liveId,k.qr,
    k.valid_until-UNIX_TIMESTAMP() AS remaining,k.lease_until>UNIX_TIMESTAMP() AS preparing
    FROM orders o JOIN checkouts k ON k.order_id=o.id LEFT JOIN courses c ON c.id=o.course
    LEFT JOIN courses live ON live.live_slug=c.slug
    WHERE o.id=? AND o.email=?`,params.id,viewer.email)
  if(!row)return reject(404)
  if(row.state==='paid')return redirect(await destination(db,row.id,viewer.email))
  if(!['pending','failed'].includes(row.state))return redirect('/mine')
  if(!pay)return reject(503,'收款暂未开通')
  const waiting=!!row.preparing
  const failed=row.state==='failed'||(!waiting&&!row.qr&&!!pay)
  const expired=!failed&&!waiting&&row.remaining<=0
  const qr=pay&&!expired&&!failed&&!waiting?await QRCode.toDataURL(row.qr):null
  return {title:row.title||'全站月卡 · 30 天',id:row.id,amount:row.amount,
    qr,waiting,failed,expired,remaining:Math.max(0,row.remaining),item:row.course?row.liveId:'month'}
}
