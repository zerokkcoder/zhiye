export default defineEventHandler(async event=>{
  const {db,viewer,recordAdmin}=event.node.req.services
  if(!viewer.admin)throw createError({statusCode:403})
  const {status,reason}=event.node.req.body||{}
  if(!['live','rejected','offline'].includes(status)||typeof reason!=='string'||reason.length>300||
    (status==='rejected'&&!reason.trim())){
    setResponseStatus(event,400)
    return '退回时请填写原因'
  }
  const id=getRouterParam(event,'id')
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
  return sendRedirect(event,'/admin')
})
