import {refreshOrder} from './payment.js'

// Delay after each attempt. Reserve the next slot before contacting Alipay
// so a crashed process cannot leave a permanent lock or retry indefinitely.
const delays=[60,120,240,480,900,1800,3600,7200,14400,28800,43200,null]

export async function backfillChecks(db){
  await db.run(`INSERT INTO payment_checks(order_id,next_at)
    SELECT o.id,o.created+60 FROM orders o
    LEFT JOIN payment_checks p ON p.order_id=o.id
    WHERE o.state IN ('pending','failed') AND p.order_id IS NULL
    ON DUPLICATE KEY UPDATE attempts=payment_checks.attempts`)
}

export async function recoverOrders(db,pay){
  const due=await db.all(`SELECT p.order_id,p.attempts,o.email FROM payment_checks p
    JOIN orders o ON o.id=p.order_id LEFT JOIN checkouts k ON k.order_id=o.id
    WHERE p.next_at<=UNIX_TIMESTAMP() AND COALESCE(k.lease_until,0)<=UNIX_TIMESTAMP()
    ORDER BY p.next_at,p.order_id LIMIT 10`)
  for(const {order_id:id,attempts,email} of due){
    const claim=await db.run(`UPDATE payment_checks SET attempts=attempts+1,last_at=UNIX_TIMESTAMP(),
      next_at=UNIX_TIMESTAMP()+?,result='running'
      WHERE order_id=? AND attempts=? AND next_at<=UNIX_TIMESTAMP()`,delays[attempts]??null,id,attempts)
    if(!claim.affectedRows)continue
    let result
    try{result=await refreshOrder(db,pay,id,email,'recovery')}
    catch{result='exception'}
    await db.run(`UPDATE payment_checks SET result=?,
      next_at=IF(? IN ('checked','unchanged','missing'),NULL,next_at)
      WHERE order_id=? AND attempts=? AND result='running'`,result,result,id,attempts+1)
  }
}

export function startRecovery(server,db,pay,env){
  if(!pay?.query||env.PAYMENT_RECOVERY==='off')return
  let timer,stopped=false,initialized=false
  server.once('close',()=>{stopped=true;clearTimeout(timer)})
  async function tick(){
    try{
      if(!initialized){
        await backfillChecks(db)
        initialized=true
      }
      await recoverOrders(db,pay)
    }catch{console.error('后台补单任务异常，请检查数据库连接及表权限')}
    if(!stopped)timer=setTimeout(tick,15000).unref()
  }
  server.once('listening',tick)
}
