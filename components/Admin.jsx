import {useState,useRef} from 'react'
import {date,money} from './Orders'

export function Admin({courses,requests,today}){
  const labels={pending:'待审核',live:'已上架',offline:'已下架',rejected:'已退回'}
  return <><h2>课程审核</h2><p>点击标题预览全部课时。同一课程的新版本通过后会替换旧版。</p>
    {courses.map(row=><div key={row.id} className="row">
      <div><small>#{row.id}　{labels[row.status]} · {money(row.price)}</small>
        <h3><a href={'/course/'+row.id}>{row.title} ↗</a></h3>{row.reason} <small>{row.reviewer}</small>
      </div>
      {row.status!=='rejected'&&<form action={'/review/'+row.id} method="post">
        <input name="reason" maxLength={300} placeholder="审核意见（退回必填）"/>
        {row.status==='live'?<button name="status" value="offline" className="dark">下架</button>:<>
          <button name="status" value="rejected" className="dark">退回</button>
          <button name="status" value="live">审核上架</button></>}
      </form>}
    </div>)}
    <Refunds requests={requests}/><Billing today={today}/>
  </>
}

function Refunds({requests}){
  const labels={requested:'待审核',rejected:'已退回',processing:'处理中',pending:'待确认',
    failed:'未查到退款',success:'已退款',superseded:'订单已全退'}
  return <><h2 id="refunds">售后退款</h2>
    <p>显示全部待处理申请和近 30 天的处理结果。核准后将向支付宝发起原路退款。</p>
    {!requests.length&&<p>暂无退款申请</p>}
    {requests.map(r=><section key={r.id} className="row refund">
      <div><strong>{r.title||'全站月卡'} · {labels[r.state]} {r.amount?money(r.amount):''}</strong>
        <p>{r.email} · {date(r.created)} · 实付 {money(r.total)}</p>
        <p>订单 {r.order_id}<br/>退款请求 {r.id}</p>
        <p>申请原因　{r.reason}</p>{r.note&&<p>审核意见　{r.note}</p>}
      </div>
      {['requested','pending','failed','processing'].includes(r.state)&&
        <form method="post" action={'/admin/refund/'+r.id}>
          <input type="hidden" name="version" value={r.attempts}/>
          {r.state==='requested'?<>
            <label>核准金额（元）· 最多 {money(r.remaining)}
              <input name="amount" inputMode="decimal" type="number" min="0.01" step="0.01" max={r.remaining/100} required/>
            </label>
            <input name="note" maxLength={240} placeholder="审核意见，退回时必填" aria-label="审核意见"/>
            <label><input type="checkbox" name="confirm" value="yes" required/> 已核对订单及金额，确认退款</label>
            <div><button name="action" value="reject" formNoValidate className="plain">退回申请</button>
              <button name="action" value="approve">核准并退款</button></div>
          </>:r.busy?<span>处理中，请稍后刷新</span>:<>
            <button name="action" value="query" formNoValidate>查询退款结果</button>
            {r.orderState==='paid'&&<>
              <label><input type="checkbox" name="confirm" value="yes" required/> 确认按原请求号重试 {money(r.amount)}</label>
              <button name="action" value="retry" className="dark">先查后重试</button></>}
          </>}
        </form>}
    </section>)}</>
}

export function Security({sessions,events,number,more}){
  const actions={live:'课程上架',offline:'课程下架',rejected:'退回课程',revoke:'撤销会话',
    refund_approve:'核准退款',refund_reject:'退回退款',refund_query:'查询退款',refund_retry:'重试退款',
    verified:'二次验证通过',denied:'二次验证失败'}
  return <><h1>后台安全</h1><h2>有效会话</h2>
    <p>撤销后，该会话从下一次请求起失效。撤销当前会话会退出登录。</p>
    {sessions.map(s=><section key={s.ref} className="row">
      <div><strong>{s.email} {s.current_session?'· 当前会话':''}</strong>
        <p>编号 {s.ref.slice(0,12)} · 登录到期 {date(s.expires)}</p>
        {!!s.verified_until&&<p>后台验证到期 {date(s.verified_until)}</p>}
      </div>
      <form method="post" action={'/admin/revoke/'+s.ref}><button className="dark">{s.current_session?'撤销并退出':'撤销会话'}</button></form>
    </section>)}
    <h2>管理操作记录</h2>{!events.length&&<p>本页没有操作记录</p>}
    {events.map(e=><section key={e.id} className="row">
      <div><strong>{actions[e.action]} · {e.target}</strong><p>{date(e.occurred)} · {e.actor}</p>
        {e.detail&&<p>{e.detail}</p>}</div>
    </section>)}
    <p>{number>1&&<a href={'/admin/security?page='+(number-1)}>上一页</a>} 第 {number} 页
      {more&&<a href={'/admin/security?page='+(number+1)}>下一页</a>}</p></>
}

function Billing({today}){
  const [day,setDay]=useState(today),file=useRef(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [rows,setRows]=useState(null),[report,setReport]=useState(null)
  const issues=rows?.filter(r=>r.issue)||[]
  function clear(){setRows(null);setReport(null);setError('')}
  async function load(event){
    event.preventDefault()
    clear()
    setBusy(true)
    try{
      const f=file.current.files[0]
      if(f?.size>5*1024*1024)throw Error('文件超过 5 MB，请使用单日明细')
      const response=await fetch('/admin/payments/'+day)
      if(!response.ok||response.redirected)throw Error('读取失败，请检查日期或重新登录管理员账号')
      const data=await response.json()
      if(f){
        const {readBill,compare}=await import('./billing.js')
        setRows(compare(data.sales,readBill(await f.arrayBuffer(),day)))
      }
      setReport(data)
    }catch(e){setError(e.code||e instanceof TypeError?'读取失败，请检查网络和 CSV 文件格式':e.message)}
    finally{setBusy(false)}
  }
const sources={notify:'异步回调',manual:'手动查单',poll:'页面轮询',retry:'重试查单',recovery:'后台补单',refund:'售后退款'}
const outcomes={unverified:'验证失败',exception:'处理异常',unknown_order:'订单不存在',invalid:'字段无效',
  trade_mismatch:'交易号不符',amount_mismatch:'金额不符',credited:'首次入账',updated:'状态更新',
  requested:'申请退款',approve:'核准退款',rejected:'退回申请',query:'查询退款',retry:'重试退款',
  empty:'支付宝未返回退款明细',submitting:'开始提交退款',accepted:'退款请求已受理',unconfirmed:'未确认受理',
  pending:'退款待确认',success:'退款成功',failed:'未查到退款',
  unchanged:'状态未变',closed:'已关单',close_failed:'关单失败',not_found:'暂无交易',error:'查询或校验失败',waiting:'待付款'}
const yuan=n=>n==null?'':(n/100).toFixed(2)
async function download(audit){
  const {csv}=await import('./billing.js')
  const table=audit?[
    ['北京时间','商户订单号','来源','网关状态','结果','原状态','新状态'],
    ...report.events.map(e=>[date(e.occurred),e.order_id,sources[e.source],e.gateway,outcomes[e.outcome],e.prior_state,e.final_state])
  ]:[
    ['商户订单号','本站交易号','账单交易号','本站金额（元）','账单金额（元）','核对结果'],
    ...rows.map(r=>[r.id,r.localTrade,r.trade,yuan(r.local),yuan(r.bill),r.issue||'一致'])
  ]
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv(table)],{type:'text/csv;charset=utf-8'}))
  a.download=(audit?'支付审计':'交易对账')+'-'+day+'.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}

  return <><h2>对账与审计</h2>
    <section className="panel billing">
      <form onSubmit={load}>
        <label>账单日（北京时间）<input type="date" value={day} required disabled={busy} onChange={e=>{clear();setDay(e.target.value)}}/></label>
        <label>支付宝交易明细（可选）<input ref={file} type="file" accept=".csv" disabled={busy} onChange={clear}/></label>
        <button disabled={busy}>{busy?'读取中…':'查看当日记录'}</button>
      </form>
      <p>选择单日 CSV 可同时对账，文件仅在浏览器内处理。退款需人工复核，对账不会修改订单。</p>
      {error&&<p role="alert">{error}</p>}
      {report&&<>
        <h3>本站收款 {report.sales.length} 笔 · ¥{yuan(report.sales.reduce((n,o)=>n+o.amount,0))}（退款前）</h3>
        {rows&&<>
          {rows.every(r=>r.bill==null)&&<p>账单没有交易行，请核实文件是否完整、日期是否正确。</p>}
          <strong>核对 {rows.length} 行 · {issues.length} 行待复核</strong>
          <button className="plain" onClick={()=>download(false)}>导出完整对账单</button>
          {issues.slice(0,30).map((r,i)=><p key={i}>{r.issue} · {r.id} · 本站 {yuan(r.local)||'—'} 元 / 账单 {yuan(r.bill)||'—'} 元</p>)}
          {issues.length>30&&<p>仅展示前 30 行差异，请导出查看全部。</p>}
        </>}
        <h3>支付审计 · {report.events.length} 条 <button className="plain" onClick={()=>download(true)}>导出全部审计记录</button></h3>
        {report.events.slice(0,30).map((e,i)=><p key={i}>{date(e.occurred)} · {sources[e.source]} · {outcomes[e.outcome]} {e.order_id} {e.gateway}
          {e.prior_state&&<span> {e.prior_state} → {e.final_state}</span>}</p>)}
        {report.events.length>30&&<small>仅展示最近 30 条。</small>}
      </>}
    </section></>
}
