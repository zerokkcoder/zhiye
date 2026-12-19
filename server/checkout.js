import QRCode from 'qrcode'
import {expiry} from './payment.js'

// Serialize purchases by buyer and stable product, including different course versions.
// Commit the order before contacting Alipay so callbacks can always find it.
async function reserve(db,{email,course,monthly,renewFrom,token,pay}){
  const product=course?'course:'+course.slug:'month'
  return db.transaction(async tx=>{
    await tx.run(`INSERT INTO checkouts(email,product) VALUES(?,?)
      ON DUPLICATE KEY UPDATE product=product`,email,product)
    const slot=await tx.get(`SELECT order_id,valid_until,lease_until,UNIX_TIMESTAMP() AS clock
      FROM checkouts WHERE email=? AND product=? FOR UPDATE`,email,product)
    // Before PAY-02 the provider QR was not saved. Reuse the latest still
    // potentially payable order number within Alipay's two-hour QR window.
    let previousId=slot.order_id
    if(!previousId){
      const legacy=await tx.get(`SELECT o.id FROM orders o LEFT JOIN courses c ON c.id=o.course
        WHERE o.email=? AND o.state='pending' AND o.created>=UNIX_TIMESTAMP()-7200
        AND ${course?'c.slug=?':'o.course IS NULL'}
        ORDER BY o.created DESC,o.id DESC LIMIT 1`,email,...(course?[course.slug]:[]))
      previousId=legacy?.id
    }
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
    if(order&&(slot.valid_until>slot.clock||slot.lease_until>slot.clock))return {id:order.id}
    if(!order){
      order={id:token().slice(0,32),amount:course?.price??monthly,course:course?.id??null}
      await tx.run('INSERT INTO orders(id,email,course,amount,created) VALUES(?,?,?,?,UNIX_TIMESTAMP())',
        order.id,email,order.course,order.amount)
    }else if(order.state==='failed'){
      await tx.run("UPDATE orders SET state='pending' WHERE id=?",order.id)
    }
    const title=order.course?(await tx.get('SELECT title FROM courses WHERE id=?',order.course)).title:'全站月卡 · 30 天'
    const lease=pay?slot.clock+60:0
    if(pay?.query)await tx.run(`INSERT INTO payment_checks(order_id,next_at) VALUES(?,?)
      ON DUPLICATE KEY UPDATE next_at=?,attempts=0,last_at=NULL,result=NULL`,order.id,lease,lease)
    await tx.run(`UPDATE checkouts SET order_id=?,qr=NULL,valid_until=?,lease_until=?
      WHERE email=? AND product=?`,order.id,pay?0:slot.clock+900,lease,email,product)
    return {...order,title,lease}
  })
}

export function registerCheckout(app,{db,demo,sandbox,pay,monthly,token,limit,login}){
  const {run,get}=db
  app.post('/buy/:item',login,limit(20),async (req,res)=>{
    if(req.body?.channel!==undefined)return res.status(400).send('支付方式已更新，请返回课程页面使用支付宝当面付。')
    if(!res.locals.enabled)return res.status(503).send('收款暂未开通')
    const item=req.params.item
    if(item!=='month'&&!/^[1-9]\d*$/.test(item))return res.sendStatus(404)
    const course=item==='month'?null:await get("SELECT id,slug FROM courses WHERE id=? AND status='live'",item)
    if(course===undefined||course&&req.services.viewer.owned.has(course.slug))return res.sendStatus(409)
    if(pay?.query){
      const previous=await get(`SELECT o.id FROM checkouts k JOIN orders o ON o.id=k.order_id
        WHERE k.email=? AND k.product=? AND o.state IN ('pending','failed')
        AND k.lease_until<=UNIX_TIMESTAMP() AND k.valid_until<=UNIX_TIMESTAMP()`,
        res.locals.email,course?'course:'+course.slug:'month')
      if(previous){
        const gateway=await req.services.refresh(previous.id,res.locals.email,'retry').catch(()=>'error')
        if(gateway==='error'||gateway==='waiting')return res.redirect(303,'/checkout/'+previous.id)
        if(gateway==='checked'||gateway==='unchanged')return res.redirect(303,'/mine')
      }
    }
    const order=await reserve(db,{email:res.locals.email,course,monthly,
      renewFrom:req.body?.renewFrom??'0',token,pay})
    if(order.conflict)return res.sendStatus(409)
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
        return res.status(502).send('暂时无法生成付款码。已付款请在我的学习中查单，未付款可返回重试原订单。')
      }
      await run(`UPDATE checkouts SET qr=?,valid_until=UNIX_TIMESTAMP()+900,lease_until=0
        WHERE order_id=? AND lease_until=?`,qr,order.id,order.lease)
    }
    res.redirect(303,'/checkout/'+order.id)
  })

  app.get('/checkout/:id',login,async(req,res)=>{
    const row=await get(`SELECT o.id,o.state,o.amount,o.course,c.title,k.qr,
      k.valid_until-UNIX_TIMESTAMP() AS remaining,k.lease_until>UNIX_TIMESTAMP() AS preparing
      FROM orders o JOIN checkouts k ON k.order_id=o.id LEFT JOIN courses c ON c.id=o.course
      WHERE o.id=? AND o.email=?`,req.params.id,res.locals.email)
    if(!row)return res.sendStatus(404)
    if(!['pending','failed'].includes(row.state))return res.redirect('/mine')
    if(!res.locals.enabled)return res.status(503).send('收款暂未开通')
    const waiting=!!row.preparing
    const failed=row.state==='failed'||(!waiting&&!row.qr&&!!pay)
    const expired=!failed&&!waiting&&row.remaining<=0
    const qr=pay&&!expired&&!failed&&!waiting?await QRCode.toDataURL(row.qr):null
    return req.view('checkout',{title:row.title||'全站月卡 · 30 天',id:row.id,amount:row.amount,
      qr,waiting,failed,expired,remaining:Math.max(0,row.remaining),item:row.course??'month'})
  })

  if(demo&&!sandbox)app.post('/simulate/:id',login,async (req,res)=>{
    await run(`UPDATE orders o JOIN checkouts k ON k.order_id=o.id SET o.state='paid',o.paid=UNIX_TIMESTAMP()
      WHERE o.id=? AND o.email=? AND o.state='pending' AND k.valid_until>UNIX_TIMESTAMP()`,req.params.id,res.locals.email)
    res.redirect('/mine')
  })
}
