import {recordAdmin} from './admin.js'
import {reject} from './http.js'

function courseId(value){
  if(typeof value!=='string'||!/^[1-9]\d*$/.test(value)||Number(value)>2147483647)reject(404)
  return Number(value)
}

const eventsSql=` FROM admin_events e JOIN courses c ON e.target=CAST(c.id AS CHAR)
  WHERE c.slug=? AND e.action IN ('live','offline','rejected','rollback')`

export async function versions({db,params,query}){
  const id=courseId(params.id)
  return db.transaction(async tx=>{
    const current=await tx.get('SELECT slug FROM courses WHERE id=?',id)
    if(!current)reject(404)
    const rows=await tx.all(`SELECT id,title,category,price,art,intro,status,reason,reviewer,
      reviewed,UNIX_TIMESTAMP(created) AS created FROM courses WHERE slug=? ORDER BY id DESC`,current.slug)
    const selected=rows.find(row=>row.id===id)
    const live=rows.find(row=>row.status==='live')
    const base=query.base!==undefined?rows.find(row=>row.id===courseId(query.base)):
      (live&&live.id!==id?live:rows.find(row=>row.id<id))
    if(query.base!==undefined&&(!base||base.id===id))reject(400,'请选择同一门课的其他版本')
    const history=await tx.all('SELECT e.id,e.action,e.actor,e.detail,e.occurred,e.target'+eventsSql+
      ' ORDER BY e.id DESC',current.slug)
    // Compare compiled content (including shared CSS/JS) without sending the HTML to the dashboard.
    const lessons=await tx.all(`SELECT course,num,title,SHA2(html,256) AS digest FROM lessons
      WHERE course IN (?,?) ORDER BY num`,id,base?.id??id)
    const before=new Map(lessons.filter(l=>l.course===base?.id).map(l=>[l.num,l]))
    const after=new Map(lessons.filter(l=>l.course===id).map(l=>[l.num,l]))
    const changes=[...new Set(lessons.map(l=>l.num))].map(num=>{
      const a=before.get(num),b=after.get(num)
      const state=!a?'新增':!b?'移除':a.digest!==b.digest?'内容变更':a.title!==b.title?'标题变更':'未变'
      return {num,state,before:a?.title??null,after:b?.title??null}
    })
    return {slug:current.slug,rows,selected,base:base??null,live:live??null,history,changes,
      revision:(live?.id??0)+':'+(history[0]?.id??0)}
  })
}

export async function review({db,viewer,body,params,res}){
  const id=courseId(params.id)
  const {status,reason,revision}=body
  if(!['live','offline','rejected','rollback'].includes(status)||typeof reason!=='string'||reason.length>300)
    reject(400,'请检查操作和审核意见，意见最多 300 字')
  if(['rejected','rollback'].includes(status)&&!reason.trim())reject(400,'退回和恢复历史版本时请填写原因')
  const course=await db.get('SELECT slug FROM courses WHERE id=?',id)
  if(!course)reject(404)
  const {slug}=course
  await db.transaction(async tx=>{
    // All writers for this slug take the same lock before reading the current publication.
    await tx.get('SELECT id FROM courses WHERE slug=? ORDER BY id LIMIT 1 FOR UPDATE',slug)
    const row=await tx.get('SELECT status FROM courses WHERE id=? FOR UPDATE',id)
    const live=await tx.get('SELECT id FROM courses WHERE live_slug=? FOR UPDATE',slug)
    const latest=await tx.get('SELECT MAX(e.id) AS lastId'+eventsSql,slug)
    const expected=(live?.id??0)+':'+(latest.lastId??0)
    const required={live:'pending',rejected:'pending',offline:'live',rollback:'offline'}
    if(revision!==expected||row?.status!==required[status])
      reject(409,'审核状态已变化，请刷新版本页并重新核对')
    const publish=status==='live'||status==='rollback'
    const update=async(target,state,note)=>{
      await tx.run('UPDATE courses SET status=?,reason=?,reviewer=?,reviewed=UNIX_TIMESTAMP() WHERE id=?',
        state,note,viewer.email,target)
    }
    if(publish&&live){
      const note='换版至 #'+id
      await update(live.id,'offline',note)
      await recordAdmin(tx,viewer.email,'offline',String(live.id),note)
    }
    await update(id,publish?'live':status,reason.trim())
    await recordAdmin(tx,viewer.email,status,String(id),reason.trim())
  })
  res.redirect(302,'/admin')
}
