import {page} from '../../../server/http.js'
import {versions} from '../../../server/versions.js'
import {date,money} from '../../../components/Orders'

export const getServerSideProps=page('versions',versions,'staff')

const labels={pending:'待审核',live:'已上架',offline:'已下架',rejected:'已退回'}
const actions={live:'上架',offline:'下架',rejected:'退回',rollback:'恢复历史版本'}
const fields={title:'标题',price:'定价',category:'分类',intro:'简介',art:'封面编号'}
const versionUrl=id=>'/admin/versions/'+id

export default function Versions({slug,selected,base,live,rows,history,changes,revision}){
  const {id,status}=selected
  const pending=status==='pending',restore=status==='offline'
  const replace=(pending||restore)&&live
  return <div className="editor">
    <a href="/admin">← 返回课程审核</a>
    <h1>{selected.title}</h1>
    <p>课程标识 <code>{slug}</code> · 当前查看 #{id} · {labels[status]} · {money(selected.price)}</p>
    <div className="filters">
      <a className="btn" href={'/course/'+id}>预览全部课时 ↗</a>
      {rows.map(row=><a key={row.id} className={row.id===id?'current filter':'filter'} href={versionUrl(row.id)}>
        #{row.id} {labels[row.status]}</a>)}
    </div>
    <section>
      <h2>版本对比</h2>
      {base?<form action={versionUrl(id)} method="get">
        <label>对照版本 <select name="base" defaultValue={base.id}>
          {rows.filter(r=>r.id!==id).map(r=><option key={r.id} value={r.id}>#{r.id} {r.title} · {labels[r.status]}</option>)}
        </select></label> <button>比较</button>
      </form>:<p>这是首个版本。</p>}
      <div className="comparison">
        <b>项目</b><b>{base?'对照 #'+base.id:'尚无对照'}</b><b>查看 #{id}</b>
      </div>
      {Object.entries(fields).map(([key,label])=>{
        const display=row=>!row?'—':key==='price'?money(row.price):row[key]
        return <div key={key} className={'comparison '+(base&&selected[key]!==base[key]?'changed':'')}>
          <b>{label}</b><span>{display(base)}</span><span>{display(selected)}</span>
        </div>
      })}
      <p>按课时序号比较，包含内嵌样式和脚本。点击课名查看对应版本。</p>
      {changes.map(c=><div key={c.num} className={'comparison '+(c.state==='未变'?'':'changed')}>
        <b>{c.num} · {c.state}</b>
        {c.before?<a href={'/course/'+base.id+'/'+c.num}>{c.before} ↗</a>:<span>—</span>}
        {c.after?<a href={'/course/'+id+'/'+c.num}>{c.after} ↗</a>:<span>—</span>}
      </div>)}
    </section>
    <section>
      <h2>审核 #{id}</h2>
      <p>提交于 {date(selected.created)} · {labels[status]}</p>
      {replace&&<p className="warning">确认是同一门课程后再操作。上架将替换 #{live.id}《{live.title}》，原买断学员将获得此版本。</p>}
      {status==='rejected'?<p>退回原因　{selected.reason}。修改后重新提交。</p>:
        <form method="post" action={'/review/'+id}>
          <input type="hidden" name="revision" value={revision}/>
          <label>审核意见（退回、恢复时必填）
            <input name="reason" maxLength={300} required={restore} placeholder="记录审核结论或需要修改的内容"/>
          </label>
          <div className="filters">
            {pending&&<button name="status" value="rejected" className="dark">退回</button>}
            <button name="status" value={restore?'rollback':pending?'live':'offline'}>
              {restore?'恢复此版本':pending?'审核上架':'下架'}</button>
          </div>
        </form>}
    </section>
    <section><h2>历史审核意见</h2>
      {!history.length&&<p>尚无审核记录</p>}
      {history.map(e=><article key={e.id}>
        <strong>#{e.target} · {actions[e.action]}</strong>　<small>{date(e.occurred)} · {e.actor}</small>
        <p>{e.detail||'未填写意见'}</p>
      </article>)}
    </section>
  </div>
}
