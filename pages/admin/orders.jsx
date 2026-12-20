import {useState} from 'react'
import {page} from '../../server/http.js'
import {searchOrders} from '../../server/orderSearch.js'
import {date,money,orderLabels,Recovery} from '../../components/Orders'

export const getServerSideProps=page('orderSearch',async({db})=>({initial:await searchOrders(db)}),'staff')

function entitlement(order,clock){
  if(order.state==='refunded')return '本单权益已撤销'
  if(order.state!=='paid')return '本单未开通权益'
  if(order.course)return '单课买断 · 长期有效'
  const {start,until}=order.period
  return '全站月卡 · '+(clock<start?'待生效':clock<until?'生效中':'已到期')
}

function Order({order:o,clock}){
  const refunded=o.state==='refunded'?o.amount:o.returned
  const partial=o.state==='paid'&&refunded>0
  const version={live:'已上架',offline:'已下架',pending:'待审核',rejected:'已退回'}
  return <details className="order-item">
    <summary>
      <span><strong>{o.title||'全站月卡 · 30 天'}</strong>　{money(o.amount)}<br/>
        <small>{date(o.created)} · {o.email}</small></span>
      <span className="order-state">{partial?'部分退款':orderLabels[o.state]||'待核实'}</span>
      <span className="order-id">订单号 {o.id}</span>
    </summary>
    <dl>
      <dt>支付宝交易号</dt><dd>{o.trade||'暂无记录'}</dd>
      <dt>支付时间</dt><dd>{o.paymentTime?date(o.paymentTime):o.paid?'未返回，本站入账于 '+date(o.paid):'暂无记录'}</dd>
      {o.paymentTime&&o.paid?<><dt>本站入账</dt><dd>{date(o.paid)}</dd></>:null}
      <dt>订单金额</dt><dd>{money(o.amount)}{refunded>0&&' · 已退 '+money(refunded)+' · 退款后余额 '+money(o.amount-refunded)}</dd>
      {o.course&&<>
        <dt>购买版本</dt><dd><a href={'/admin/versions/'+o.course}>#{o.course} · {o.slug} · {version[o.versionState]} ↗</a></dd>
        <dt>当前在架</dt><dd>{o.liveId?<a href={'/course/'+o.liveId}>#{o.liveId} ↗</a>:'暂无在架版本'}</dd>
      </>}
      <dt>权益来源</dt><dd>{entitlement(o,clock)}</dd>
      {o.period&&<><dt>本单有效期</dt><dd>{date(o.period.start)} 至 {date(o.period.until)}</dd></>}
    </dl>
    <Recovery o={o}/>
  </details>
}

export default function Orders({initial}){
  const [data,setData]=useState(initial)
  const [filters,setFilters]=useState({})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [generation,setGeneration]=useState(0)
  async function run(values,page=1){
    if(busy)return
    setBusy(true)
    setError('')
    try{
      const response=await fetch('/api/admin/orders',{method:'POST',body:new URLSearchParams({...values,page})})
      if(response.status===403||response.redirected)throw Error('管理员授权已过期，请重新登录。')
      if(response.status===400)throw Error(await response.text())
      if(!response.ok)throw Error('订单检索失败，请稍后重试。')
      setData(await response.json())
      setFilters(values)
      setGeneration(n=>n+1)
    }catch(e){setError(e instanceof TypeError?'无法连接，请检查网络。':e.message)}
    finally{setBusy(false)}
  }
  return <div className="editor order-search">
    <a href="/admin">← 返回管理后台</a>
    <h1>订单检索</h1>
    <p>按下单日期筛选，含起止两天。所有时间均为北京时间。订单号和邮箱需完整输入。</p>
    <form autoComplete="off" method="post" action="/api/admin/orders"
      onSubmit={e=>{e.preventDefault();run(Object.fromEntries(new FormData(e.currentTarget)))}}
      onReset={()=>run({})}>
      <label>商户订单号或支付宝交易号<input name="number" maxLength={80} placeholder="完整编号"/></label>
      <label>学员邮箱<input name="email" type="email" maxLength={200} placeholder="完整邮箱"/></label>
      <label>开始日期<input name="from" type="date"/></label>
      <label>结束日期<input name="to" type="date"/></label>
      <label>订单状态<select name="state">
        <option value="">全部状态</option>
        {Object.entries(orderLabels).map(([key,label])=><option key={key} value={key}>{key==='paid'?'已付款（含部分退款）':label}</option>)}
        <option value="partial">部分退款</option>
      </select></label>
      <div><button disabled={busy}>查询订单</button> <button disabled={busy} type="reset" className="plain">重置</button></div>
    </form>
    {error&&<p role="alert">{error}</p>}
    <p role="status">{busy?'正在查询…':error?'下方保留上一次查询结果。':data.total?'共 '+data.total+' 笔 · 点击订单查看详情':'没有匹配的订单，请调整筛选条件。'}</p>
    <div key={generation}>{data.items.map(o=><Order key={o.id} order={o} clock={data.clock}/>)}</div>
    {data.pages>1&&<div className="bar">
      <button disabled={busy||data.page<=1} onClick={()=>run(filters,data.page-1)}>上一页</button>
      <span>第 {data.page} / {data.pages} 页</span>
      <button disabled={busy||data.page>=data.pages} onClick={()=>run(filters,data.page+1)}>下一页</button>
    </div>}
    <p>权益仅指本单贡献。月卡按有效入账订单依次叠加，退款后重新计算。部分退款金额仅统计本站已确认的退款。</p>
  </div>
}
