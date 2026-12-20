export async function content(req,res){
  const {db,viewer,prepareLesson}=req.services
  const {id,num}=req.params
  if(![id,num].every(v=>/^[1-9]\d*$/.test(v)&&Number(v)<=2147483647))return res.sendStatus(404)
  const course=await db.prisma.course.findUnique({where:{id:Number(id)},select:{slug:true,status:true}})
  if(!viewer.visible(course))return res.sendStatus(404)
  if(num!=='1'&&!viewer.access(course))return res.sendStatus(403)
  const lesson=await db.prisma.lesson.findUnique({
    where:{course_num:{course:Number(id),num:Number(num)}},select:{html:true}
  })
  if(!lesson)return res.sendStatus(404)
  res.set('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
  res.set('Referrer-Policy','no-referrer')
  res.set('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  res.set('X-DNS-Prefetch-Control','off')
  res.set('Content-Type','text/html; charset=utf-8')
  // Stored lessons may predate the current import policy.
  try{return res.send(prepareLesson(lesson.html))}
  catch{return res.status(422).send('Lesson requires review')}
}

export async function review(req,res){
  const {db,viewer,recordAdmin}=req.services
  const {status,reason}=req.body||{}
  if(!['live','rejected','offline'].includes(status)||typeof reason!=='string'||reason.length>300||
    (status==='rejected'&&!reason.trim())){
    return res.status(400).send('退回时请填写原因')
  }
  const id=req.params.id
  await db.transaction(async tx=>{
    const {get,run}=tx
    const c=await get('SELECT * FROM courses WHERE id=? FOR UPDATE',id)
    if(!c||(status==='offline'?c.status!=='live':!['pending','offline'].includes(c.status)))return
    if(status==='live'){
      const old=await get("SELECT id FROM courses WHERE live_slug=? FOR UPDATE",c.slug)
      if(old){
        await run("UPDATE courses SET status='offline' WHERE id=?",old.id)
        await recordAdmin(tx,viewer.email,'offline',String(old.id),'换版至 #'+c.id)
      }
    }
    await run('UPDATE courses SET status=?,reason=?,reviewer=?,reviewed=UNIX_TIMESTAMP() WHERE id=?',status,reason,viewer.email,c.id)
    await recordAdmin(tx,viewer.email,status,String(c.id),reason)
  })
  return res.redirect('/admin')
}

function orderState(req){
  return req.services.db.prisma.order.findFirst({
    where:{id:req.params.id,email:req.services.viewer.email},select:{state:true}
  })
}
export async function status(req,res){
  return res.json(await orderState(req)||{})
}
export async function refresh(req,res){
  const poll=req.get('accept')==='application/json'
  let gateway
  try{gateway=await req.services.refresh(req.params.id,req.services.viewer.email,poll?'poll':'manual')}
  catch{gateway='error'}
  if(gateway==='missing')return res.sendStatus(404)
  const order=await orderState(req)
  if(!order)return res.sendStatus(404)
  if(poll)return res.json({...order,gateway})
  if(['pending','failed'].includes(order.state)&&gateway==='error')
    return res.status(502).send('支付宝查单失败，请稍后重试，勿重复付款。')
  return res.redirect('/mine')
}
