const select={id:true,slug:true,title:true,category:true,intro:true,price:true,art:true,status:true}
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

export function getServerSideProps({req,res}){
  res.setHeader('Cache-Control','private, no-store')
  if(!req.coursePage)return {notFound:true}
  return {props:{site:req.coursePage}}
}

export async function catalog({req}){
  const {prisma}=req.services.db
  const courses=await prisma.course.findMany({select,where:{status:'live'},orderBy:{id:'desc'}})
  return {courses:courses.map(req.services.viewer.present)}
}

export async function library({req}){
  const {prisma,all}=req.services.db
  const {email,access,present}=req.services.viewer
  const history=await all(orders+' WHERE o.email=? ORDER BY o.created DESC',email)
  const courses=(await prisma.course.findMany({select,where:{status:{in:['live','offline']}},orderBy:[{status:'asc'},{id:'desc'}]}))
    .filter(access).filter((c,i,a)=>a.findIndex(x=>x.slug===c.slug)===i).map(present)
  const requests=await all(`SELECT r.order_id,r.amount,r.state,r.note,r.reason,r.created
    FROM refunds r JOIN orders o ON o.id=r.order_id WHERE o.email=? ORDER BY r.created DESC`,email)
  return {orders:history,courses,requests}
}

export async function dashboard({req}){
  const {prisma,all}=req.services.db
  return {
    today:new Date(Date.now()+28800000).toISOString().slice(0,10),
    requests:await all(`SELECT r.id,r.order_id,r.state,r.amount,r.reason,r.note,r.created,r.attempts,
      r.lease_until>UNIX_TIMESTAMP() AS busy,o.email,o.amount AS total,o.state AS orderState,c.title,
      o.amount-COALESCE((SELECT SUM(f.amount) FROM refunds f WHERE f.order_id=o.id AND f.state='success'),0) AS remaining
      FROM refunds r JOIN orders o ON o.id=r.order_id LEFT JOIN courses c ON c.id=o.course
      WHERE r.active_order IS NOT NULL OR r.updated>=UNIX_TIMESTAMP()-30*86400
      ORDER BY r.active_order IS NULL,r.updated DESC`),
    courses:await prisma.course.findMany({select:{id:true,title:true,price:true,status:true,reason:true,reviewer:true},orderBy:{id:'desc'}}),
    orders:await all(`SELECT history.*,p.attempts,p.last_at,p.next_at,p.result,
      p.result='running' AND p.last_at<UNIX_TIMESTAMP()-60 AS interrupted
      FROM (${orders} ORDER BY o.created DESC LIMIT 100) history
      LEFT JOIN payment_checks p ON p.order_id=history.id ORDER BY history.created DESC`)
  }
}

export function registerPages(app,db,login,staff){
  const {prisma}=db
  app.get('/',req=>req.view('home'))
  app.get('/terms',req=>req.view('terms'))
  app.get('/mine',login,req=>req.view('mine'))
  app.get('/admin',staff,req=>req.view('admin'))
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
  app.get('/course/:id{/:num}',async(req,res)=>{
    const {visible,access,present}=req.services.viewer
    if(!/^[1-9]\d*$/.test(req.params.id)||Number(req.params.id)>2147483647)return res.sendStatus(404)
    const c=await prisma.course.findUnique({select,where:{id:Number(req.params.id)}})
    if(!visible(c))return res.sendStatus(404)
    const lessons=await prisma.lesson.findMany({where:{course:c.id},select:{num:true,title:true},orderBy:{num:'asc'}})
    const num=Number(req.params.num||0)
    if(req.params.num){
      if(!Number.isInteger(num)||!lessons[num-1])return res.sendStatus(404)
      if(num!==1&&!access(c))return res.sendStatus(403)
    }
    return req.view('detail',{course:present(c),lessons,num})
  })
}
