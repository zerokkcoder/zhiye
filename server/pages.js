const fields='id,slug,title,category,intro,price,art,status'
// A QR deadline only changes presentation. Payment can still arrive afterwards.
const orders=`SELECT o.id,o.email,o.amount,o.created,c.title,k.order_id IS NOT NULL AS linked,
  CASE
    WHEN o.state='closed' AND o.paid IS NOT NULL THEN 'refunded'
    WHEN o.state<>'pending' THEN o.state
    WHEN k.lease_until>UNIX_TIMESTAMP() THEN 'preparing'
    WHEN k.valid_until>UNIX_TIMESTAMP() THEN 'pending'
    WHEN k.valid_until=0 THEN 'failed'
    WHEN k.valid_until IS NOT NULL OR o.created<=UNIX_TIMESTAMP()-900 THEN 'expired'
    ELSE 'pending'
  END AS state
  FROM orders o LEFT JOIN courses c ON c.id=o.course LEFT JOIN checkouts k ON k.order_id=o.id`

export function registerPages(app,db,login,staff){
  const {get,all}=db
  app.get('/',async(req,res)=>{
    const courses=await all("SELECT "+fields+" FROM courses WHERE status='live' ORDER BY id DESC")
    return req.view('home',{courses:courses.map(req.services.viewer.present)})
  })
  app.get('/terms',req=>req.view('terms'))
  app.get('/mine',login,async(req,res)=>{
    const {email,access,present}=req.services.viewer
    const history=await all(orders+' WHERE o.email=? ORDER BY o.created DESC',email)
    const courses=(await all("SELECT "+fields+" FROM courses WHERE status IN ('live','offline') ORDER BY status,id DESC"))
      .filter(access).filter((c,i,a)=>a.findIndex(x=>x.slug===c.slug)===i).map(present)
    const requests=await all(`SELECT r.order_id,r.amount,r.state,r.note,r.reason,r.created
      FROM refunds r JOIN orders o ON o.id=r.order_id WHERE o.email=? ORDER BY r.created DESC`,email)
    return req.view('mine',{orders:history,courses,requests})
  })
  app.get('/admin/payments/:day',staff,async(req,res)=>{
    const day=req.params.day
    const start=Date.parse(day+'T00:00:00+08:00')/1000
    if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(start)||
      new Date((start+28800)*1000).toISOString().slice(0,10)!==day)return res.sendStatus(400)
    const report=await db.transaction(async tx=>{
      const sales=await tx.all(`SELECT o.id,o.amount,o.provider_id,o.state FROM orders o
        LEFT JOIN payment_events e ON e.order_id=o.id AND e.payment_time IS NOT NULL
        WHERE o.paid IS NOT NULL AND COALESCE(e.payment_time,o.paid)>=?
        AND COALESCE(e.payment_time,o.paid)<? ORDER BY o.id`,start,start+86400)
      const events=await tx.all(`SELECT occurred,order_id,source,gateway,outcome,prior_state,final_state
        FROM payment_events WHERE occurred>=? AND occurred<? ORDER BY occurred DESC,id DESC`,start,start+86400)
      return {sales,events}
    })
    res.json(report)
  })
  app.get('/admin',staff,async req=>req.view('admin',{
    today:new Date(Date.now()+28800000).toISOString().slice(0,10),
    requests:await all(`SELECT r.id,r.order_id,r.state,r.amount,r.reason,r.note,r.created,r.attempts,
      r.lease_until>UNIX_TIMESTAMP() AS busy,o.email,o.amount AS total,o.state AS orderState,c.title,
      o.amount-COALESCE((SELECT SUM(f.amount) FROM refunds f WHERE f.order_id=o.id AND f.state='success'),0) AS remaining
      FROM refunds r JOIN orders o ON o.id=r.order_id LEFT JOIN courses c ON c.id=o.course
      WHERE r.active_order IS NOT NULL OR r.updated>=UNIX_TIMESTAMP()-30*86400
      ORDER BY r.active_order IS NULL,r.updated DESC`),
    courses:await all('SELECT id,title,price,status,reason,reviewer FROM courses ORDER BY id DESC'),
    orders:await all(`SELECT history.*,p.attempts,p.last_at,p.next_at,p.result,
      p.result='running' AND p.last_at<UNIX_TIMESTAMP()-60 AS interrupted
      FROM (${orders} ORDER BY o.created DESC LIMIT 100) history
      LEFT JOIN payment_checks p ON p.order_id=history.id ORDER BY history.created DESC`)
  }))
  app.get('/course/:id{/:num}',async(req,res)=>{
    const {visible,access,present}=req.services.viewer
    if(!/^[1-9]\d*$/.test(req.params.id))return res.sendStatus(404)
    const c=await get('SELECT '+fields+' FROM courses WHERE id=?',req.params.id)
    if(!visible(c))return res.sendStatus(404)
    const lessons=await all('SELECT num,title FROM lessons WHERE course=? ORDER BY num',c.id)
    const num=Number(req.params.num||0)
    if(req.params.num){
      if(!Number.isInteger(num)||!lessons[num-1])return res.sendStatus(404)
      if(num!==1&&!access(c))return res.sendStatus(403)
    }
    return req.view('detail',{course:present(c),lessons,num})
  })
}
