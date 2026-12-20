import {prepareLesson} from './lesson.js'
import {recordAdmin} from './admin.js'
import {refreshOrder} from './payment.js'
import {reject} from './http.js'

export async function content({db,viewer,params,res}){
  const {id,num}=params
  if(![id,num].every(v=>/^[1-9]\d*$/.test(v)&&Number(v)<=2147483647))return reject(404)
  const course=await db.prisma.course.findUnique({where:{id:Number(id)},select:{slug:true,status:true}})
  if(!viewer.visible(course))return reject(404)
  if(num!=='1'&&!viewer.access(course))return reject(403)
  const lesson=await db.prisma.lesson.findUnique({
    where:{course_num:{course:Number(id),num:Number(num)}},select:{html:true}
  })
  if(!lesson)return reject(404)
  res.setHeader('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  res.setHeader('X-DNS-Prefetch-Control','off')
  res.setHeader('Content-Type','text/html; charset=utf-8')
  // Stored lessons may predate the current import policy.
  try{return res.send(prepareLesson(lesson.html))}
  catch{return reject(422,'Lesson requires review')}
}

export async function review({db,viewer,body,params,res}){
  const {status,reason}=body||{}
  if(!['live','rejected','offline'].includes(status)||typeof reason!=='string'||reason.length>300||
    (status==='rejected'&&!reason.trim())){
    return reject(400,'退回时请填写原因')
  }
  const id=params.id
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
  return res.redirect(302,'/admin')
}

function orderState(db,id,email){
  return db.prisma.order.findFirst({where:{id,email},select:{state:true}})
}

export async function status({db,viewer,params,res}){
  return res.json(await orderState(db,params.id,viewer.email)||{})
}

export async function refresh({db,pay,viewer,params,req,res}){
  if(!pay?.query)reject(404)
  const poll=req.headers.accept==='application/json'
  let gateway
  try{gateway=await refreshOrder(db,pay,params.id,viewer.email,poll?'poll':'manual')}
  catch{gateway='error'}
  if(gateway==='missing')return reject(404)
  const order=await orderState(db,params.id,viewer.email)
  if(!order)return reject(404)
  if(poll)return res.json({...order,gateway})
  if(['pending','failed'].includes(order.state)&&gateway==='error')
    return reject(502,'支付宝查单失败，请稍后重试，勿重复付款。')
  return res.redirect(302,'/mine')
}
