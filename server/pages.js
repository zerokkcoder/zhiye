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
    return req.view('mine',{orders:history,courses})
  })
  app.get('/admin',staff,async req=>req.view('admin',{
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
