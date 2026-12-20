import {reject} from './http.js'
import {monthPeriods} from './payment.js'

// A QR deadline only changes presentation. Payment can still arrive afterwards.
export const orderState=`CASE
    WHEN o.state='closed' AND o.paid IS NOT NULL THEN 'refunded'
    WHEN o.state<>'pending' THEN o.state
    WHEN k.lease_until>UNIX_TIMESTAMP() THEN 'preparing'
    WHEN k.valid_until>UNIX_TIMESTAMP() THEN 'pending'
    WHEN k.valid_until=0 THEN 'failed'
    WHEN k.valid_until IS NOT NULL OR o.created<=UNIX_TIMESTAMP()-900 THEN 'expired'
    ELSE 'pending'
  END`

export function maskEmail(email){
  const [user,domain]=email.split('@')
  return domain?user.slice(0,1)+'***@'+domain:'***'
}

const pageSize=20
const states=['preparing','pending','failed','expired','closed','paid','refunded','partial']
const returned="(SELECT COALESCE(SUM(r.amount),0) FROM refunds r WHERE r.order_id=o.id AND r.state='success')"

function midnight(value){
  const ms=Date.parse(value+'T00:00:00+08:00')
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(ms)||
    new Date(ms+28800000).toISOString().slice(0,10)!==value)reject(400,'请填写有效日期')
  return ms/1000
}

function filters(body){
  const number=(body.number||'').trim()
  const email=(body.email||'').trim().toLowerCase()
  const {state,from,to,page='1'}=body
  if(!/^[1-9]\d{0,7}$/.test(page))reject(400,'页码无效')
  if(state&&!states.includes(state))reject(400,'订单状态无效')
  if(number&&!/^[a-zA-Z0-9_-]{1,80}$/.test(number))reject(400,'请填写完整订单号或支付宝交易号')
  if(email&&(email.length>200||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)))reject(400,'请填写完整邮箱')
  const where=[],args=[]
  if(number){
    where.push('(o.id=? OR o.provider_id=?)')
    args.push(number,number)
  }
  if(email){where.push('o.email=?');args.push(email)}
  if(from){where.push('o.created>=?');args.push(midnight(from))}
  if(to){where.push('o.created<?');args.push(midnight(to)+86400)}
  if(from&&to&&from>to)reject(400,'开始日期不能晚于结束日期')
  if(state==='partial')where.push("o.state='paid' AND "+returned+">0")
  else if(state==='paid')where.push("o.state='paid'")
  else if(state){where.push(orderState+'=?');args.push(state)}
  return {where:where.length?' WHERE '+where.join(' AND '):'',args,requestedPage:Number(page)}
}

export async function searchOrders(db,body={}){
  const {where,args,requestedPage}=filters(body)
  const source=' FROM orders o LEFT JOIN checkouts k ON k.order_id=o.id'+where
  return db.transaction(async tx=>{
    const {total,clock}=await tx.get('SELECT COUNT(*) AS total,UNIX_TIMESTAMP() AS clock'+source,...args)
    const pages=Math.max(1,Math.ceil(total/pageSize)),page=Math.min(requestedPage,pages)
    const rows=await tx.all(`SELECT h.*,c.title,c.slug,c.status AS versionState,currentCourse.id AS liveId,
      (SELECT MIN(e.payment_time) FROM payment_events e WHERE e.order_id=h.id) AS paymentTime,
      p.attempts,p.last_at,p.next_at,p.result,
      p.result='running' AND p.last_at<UNIX_TIMESTAMP()-60 AS interrupted
      FROM (SELECT o.id,o.provider_id,o.email,o.course,o.amount,o.created,o.paid,
        ${orderState} AS state,${returned} AS returned
        ${source} ORDER BY o.created DESC,o.id DESC LIMIT ${pageSize} OFFSET ${(page-1)*pageSize}) h
      LEFT JOIN courses c ON c.id=h.course LEFT JOIN courses currentCourse ON currentCourse.live_slug=c.slug
      LEFT JOIN payment_checks p ON p.order_id=h.id ORDER BY h.created DESC,h.id DESC`,...args)

    const buyers=[...new Set(rows.filter(r=>r.course===null&&r.state==='paid').map(r=>r.email))]
    const periods=new Map()
    if(buyers.length){
      const cards=await tx.all(`SELECT email,id,paid FROM orders WHERE email IN (${buyers.map(()=>'?').join(',')})
        AND course IS NULL AND state='paid' ORDER BY email,paid,id`,...buyers)
      for(const group of Map.groupBy(cards,row=>row.email.toLowerCase()).values()){
        for(const period of monthPeriods(group))periods.set(period.id,period)
      }
    }
    const items=rows.map(({email,provider_id,...row})=>({
      ...row,email:maskEmail(email),
      trade:provider_id?'****'+(provider_id.length>4?provider_id.slice(-4):''):null,
      period:periods.get(row.id)??null
    }))
    return {items,total,page,pages,clock}
  })
}
