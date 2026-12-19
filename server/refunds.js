import {randomBytes} from 'node:crypto'
import {audit} from './payment.js'
import {recordAdmin} from './admin.js'

async function totals(tx,id){
  const row=await tx.get(`SELECT COUNT(*) AS revision,
    COALESCE(SUM(IF(state='success',amount,0)),0) AS returned,
    COUNT(active_order) AS active FROM refunds WHERE order_id=?`,id)
  return {...row,returned:Number(row.returned)}
}

function cents(input){
  if(typeof input!=='string'||!/^\d{1,8}(\.\d{1,2})?$/.test(input))return 0
  return Math.round(Number(input)*100)
}

// Lock the order before its refund records. No gateway calls under a database lock.
async function claim(db,id,body,admin,simulate){
  const {action}=body
  const ref=await db.get('SELECT order_id FROM refunds WHERE id=?',id)
  if(!ref)return
  return db.transaction(async tx=>{
    const order=await tx.get('SELECT * FROM orders WHERE id=? FOR UPDATE',ref.order_id)
    const r=await tx.get('SELECT *,UNIX_TIMESTAMP() AS clock FROM refunds WHERE id=? FOR UPDATE',id)
    if(r.lease_until>r.clock||String(r.attempts)!==body.version)return
    if(action!=='reject'&&!simulate&&!order.provider_id)return
    const initial=r.state==='requested'
    if(initial){
      if(order.state!=='paid')return
      const note=typeof body.note==='string'?body.note.trim():''
      if(note.length>240)return
      if(action==='reject'){
        if(!note)return
        await tx.run(`UPDATE refunds SET state='rejected',note=?,reviewer=?,updated=UNIX_TIMESTAMP()
          WHERE id=?`,note,admin,id)
        await audit(tx,'refund','rejected',order)
        await recordAdmin(tx,admin,'refund_reject',order.id,r.id)
        return {done:true}
      }
      if(action!=='approve'||body.confirm!=='yes')return
      r.amount=cents(body.amount)
      if(!r.amount||r.amount>order.amount-(await totals(tx,order.id)).returned)return
      await tx.run('UPDATE refunds SET amount=?,note=?,reviewer=? WHERE id=?',r.amount,note,admin,id)
    }else{
      if(!['pending','processing','failed'].includes(r.state))return
      if(action!=='query'&&!(action==='retry'&&order.state==='paid'&&body.confirm==='yes'))return
    }
    await tx.run(`UPDATE refunds SET state='processing',attempts=attempts+1,
      updated=UNIX_TIMESTAMP(),lease_until=UNIX_TIMESTAMP()+90 WHERE id=?`,id)
    await audit(tx,'refund',action,order)
    await recordAdmin(tx,admin,'refund_'+action,order.id,r.id+' · ¥'+(r.amount/100).toFixed(2))
    return {order,r,action}
  })
}

async function execute(db,pay,{order,r,action}){
  // An ambiguous response never creates another out_request_no.
  if(action!=='approve'){
    const prior=await pay.queryRefund(order,r)
    const emptySandbox=pay.sandbox===true&&prior==='empty'
    if(action==='query'||(prior!=='missing'&&!emptySandbox))return prior
  }
  await audit(db,'refund','submitting',order)
  const accepted=await pay.refund(order,r)
  await audit(db,'refund',accepted?'accepted':'unconfirmed',order)
  const result=await pay.queryRefund(order,r)
  return result==='missing'&&accepted?'pending':result
}

async function finish(db,{order,r},result){
  await db.transaction(async tx=>{
    const current=await tx.get('SELECT * FROM orders WHERE id=? FOR UPDATE',order.id)
    const state=result==='success'?'success':result==='missing'?'failed':'pending'
    const saved=await tx.run(`UPDATE refunds SET state=?,lease_until=0,updated=UNIX_TIMESTAMP()
      WHERE id=? AND state='processing' AND attempts=?`,state,r.id,r.attempts+1)
    if(!saved.affectedRows)return
    let after=current.state
    if(state==='success'&&(await totals(tx,order.id)).returned===order.amount){
      await tx.run("UPDATE orders SET state='refunded' WHERE id=? AND state='paid'",order.id)
      after='refunded'
    }
    await audit(tx,'refund',['error','empty'].includes(result)?result:state,current,null,after)
  })
}

export function registerRefunds(app,{db,pay,demo,login,staff,limit}){
  const simulate=demo&&!pay&&['demo','test'].includes(db.mode)
  const available=simulate||(pay?.refund&&pay?.queryRefund&&['test',pay.sandbox?'sandbox':'production'].includes(db.mode))
  app.post('/refund/:order',login,limit(30),async(req,res)=>{
    const reason=typeof req.body?.reason==='string'?req.body.reason.trim():''
    if(!reason||reason.length>240)return res.status(400).send('请填写退款原因，最多 240 字。')
    const ok=await db.transaction(async tx=>{
      const order=await tx.get("SELECT * FROM orders WHERE id=? AND email=? AND state='paid' FOR UPDATE",
        req.params.order,res.locals.email)
      if(!order)return false
      const sum=await totals(tx,order.id)
      if(sum.active||String(sum.revision)!==req.body.version||sum.returned>=order.amount)return false
      await tx.run(`INSERT INTO refunds(id,order_id,reason,created,updated)
        VALUES(?,?,?,UNIX_TIMESTAMP(),UNIX_TIMESTAMP())`,randomBytes(16).toString('hex'),order.id,reason)
      await audit(tx,'refund','requested',order)
      return true
    })
    if(!ok)return res.status(409).send('订单无法申请或已有申请，请返回我的学习刷新。')
    res.redirect(303,'/mine')
  })
  app.post('/admin/refund/:id',staff,limit(60),async(req,res)=>{
    if(!available&&req.body?.action!=='reject')return res.status(503).send('退款渠道未配置')
    const job=await claim(db,req.params.id,req.body||{},res.locals.email,simulate)
    if(!job)return res.status(409).send('请检查金额、确认勾选或退回理由，并刷新核实最新进度。')
    if(!job.done){
      let result='error'
      try{result=simulate?'success':await execute(db,pay,job)}catch{}
      await finish(db,job,result)
    }
    res.redirect(303,'/admin#refunds')
  })
}
