import {coursePath,loginUrl} from './links'
import {useEffect,useState} from 'react'
export const money=fen=>'¥'+Number((fen/100).toFixed(2))
export const date=seconds=>new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})

export function Buy({site,item,label}){
  const path='/purchase/'+item
  const back=item==='month'?path:coursePath(site)
  return <a className="btn" href={site.email?path:loginUrl(back)}>{label}</a>
}

function Confirm({site,label,retryId}){
  const {item,amount,until,enabled}=site
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const reset=()=>setBusy(false)
    window.addEventListener('pageshow',reset)
    return ()=>window.removeEventListener('pageshow',reset)
  },[])
  return <form method="post" action={'/buy/'+item} onSubmit={()=>setBusy(true)}>
    <input type="hidden" name="expectedFen" value={amount}/>
    {retryId&&<input type="hidden" name="retryId" value={retryId}/>}
    {item==='month'&&<input type="hidden" name="renewFrom" value={until}/>}
    <button disabled={busy||!enabled}>{!enabled?'暂未开放购买':busy?'正在下单…':label}</button>
  </form>
}

export function Purchase(site){
  const {title,amount,item,active,until,previous,originalTitle,changed,email,support}=site
  const month=item==='month'
  return <section className="panel purchase">
    <small>确认购买　/　人民币（CNY）</small>
    <h2>{title}</h2>
    <div className="price"><span>{month?'全站月卡 · 30 天':'单课买断 · 长期有效'}</span><strong>{money(amount)}</strong></div>
    <p>学习账号　{email}</p>
    {changed&&<p role="alert">订单金额已更新，请重新核对后再确认。</p>}
    {previous&&<p className="notice">已有待付订单 {previous}，将沿用原订单和原金额。
      {originalTitle&&originalTitle!==title&&'原课程名为《'+originalTitle+'》。'}如已付款，请先到<a href="/mine#orders">订单记录</a>查单。</p>}
    <h3>学习权益</h3>
    {month?<p>{active?'当前有效至 '+date(until)+'（北京时间），续费从该时间起顺延 30 天。':'付款确认后立即生效，有效期 30 天。'}
      期间可学全部在架课程，下架后不再包含。到期不自动续费，不影响已买断的课程。</p>:
      <><p>付款后可长期学习本课程全部课时，后续更新包含在内。下架后仍可从「我的学习」访问。</p>
        {active&&<p className="notice">你的月卡已覆盖本课程，有效至 {date(until)}。买断后月卡到期仍可学，月卡期限不变。</p>}</>}
    <h3>退款与售后</h3>
    <p>付款后在<a href="/mine#orders">我的学习 → 订单记录</a>选择「申请退款」。管理员逐笔审核，可核准部分金额。部分退款保留权益，累计全退后{month?'扣除本单 30 天并重新计算有效期':'撤销本单买断权益'}。</p>
    {site.enabled&&<p>支付宝当面付 · 请先确认所在地区和账号支持扫码付款。</p>}
    <p>{support&&<>客服　<a href={'mailto:'+support}>{support}</a> · </>}<a href="/terms">服务条款</a> · <a href="/terms#privacy">隐私说明</a></p>
    <Confirm site={site} label={(previous?'继续支付 ':'确认购买 ')+money(amount)} retryId={previous}/>
    <a href={month?'/':'/course/'+item}>{month?'返回课程广场':active?'使用月卡学习':'返回课程'}</a>
  </section>
}

const messages={waiting:'已查到交易，等待买家付款。',not_found:'暂未查到交易。如已付款，请勿重复支付。',error:'查单失败，正在重试。请勿重复支付。'}
export function Checkout(site){
  const {id,title,amount,qr,canQuery,waiting,failed,expired,remaining,item}=site
  const [seconds,setSeconds]=useState(remaining)
  const [message,setMessage]=useState('正在等待支付宝确认…')
  useEffect(()=>{
    if(waiting){
      const timer=setTimeout(()=>location.reload(),1500)
      return ()=>clearTimeout(timer)
    }
    if(expired||failed||!qr)return
    const abort=new AbortController(),end=Date.now()+remaining*1000
    let nextQuery=Date.now()+15000,timer
    async function poll(){
      const query=canQuery&&Date.now()>=nextQuery
      if(query)nextQuery=Date.now()+30000
      try{
        const r=await fetch((query?'/refresh/':'/status/')+id,{
          method:query?'POST':'GET',headers:{Accept:'application/json'},signal:abort.signal})
        if(r.redirected)return location.replace(loginUrl('/checkout/'+id))
        if(!r.ok)throw Error()
        const order=await r.json()
        if(order.state==='paid')return location.replace(order.destination||'/mine')
        if(['closed','refunded'].includes(order.state))return location.replace('/mine')
        if(query)setMessage(messages[order.gateway]||'正在确认交易状态…')
      }catch{if(!abort.signal.aborted)setMessage(messages.error)}
      if(!abort.signal.aborted&&Date.now()+3000<end)timer=setTimeout(poll,3000)
    }
    const clock=setInterval(()=>{
      const left=Math.max(0,Math.ceil((end-Date.now())/1000))
      setSeconds(left)
      if(!left){clearInterval(clock);clearTimeout(timer);nextQuery=0;poll()}
    },1000)
    timer=setTimeout(poll,3000)
    return ()=>{clearInterval(clock);clearTimeout(timer);abort.abort()}
  },[id,qr,remaining,expired,failed,waiting,canQuery])
  return <section className="panel checkout">
    <h2>{title}　{money(amount)}</h2><small>订单号 {id}</small>
    {waiting?<p role="status">正在生成付款码，页面会自动刷新。</p>:failed||expired||!seconds?<>
      <p role="status">{failed?'预下单失败，未获取到付款码。':'付款码已过期，请勿使用旧码付款。'}</p>
      {canQuery&&<><p>如果已付款，请先查单，避免重复付款。</p>
        <form method="post" action={'/refresh/'+id}><button className="dark">重新查单</button></form></>}
      {item?<Confirm site={site} label="重试原订单" retryId={id}/>:<p>课程已下架，暂时无法重新生成付款码。</p>}
    </>:<>
      <p>打开支付宝扫一扫，核对金额后付款。确认到账后自动进入{item==='month'?'「我的学习」':'第一节付费课'}。</p>
      <img width="240" data-order={id} src={qr} alt="支付宝付款码"/>
      <p>剩余支付时间 {Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')}</p>
      <p role="status">{message}</p>
      <div className="notice">
        <strong>手机上无法扫描本屏二维码？</strong>
        <p>在自己的电脑或平板登录同一账号，从「我的学习 → 订单记录 → 继续支付」打开原付款码，再用手机支付宝扫码。不要转发付款码或重复下单。</p>
      </div>
      {canQuery&&<form method="post" action={'/refresh/'+id}><button className="dark">我已付款，核对订单</button></form>}
    </>}
    <p><a href="/mine#orders">查看订单</a> · 如已扣款仍未开通，请将订单号发给 {site.support}。</p>
  </section>
}

export const orderLabels = {preparing:'正在生成付款码',failed:'预下单失败',pending:'等待付款',
  expired:'付款码已过期',closed:'交易已关闭',paid:'已付款',refunded:'已全额退款'}

const actions = {preparing:'查看进度',failed:'重试付款',pending:'继续支付',expired:'查看订单'}
const results = {running:'查单中',waiting:'等待买家付款',not_found:'支付宝暂无交易',
  error:'网关或交易校验失败',exception:'请求或处理异常',checked:'已确认',unchanged:'订单已处理'}

export function Recovery({o}){
  if(!o.attempts)return null
  return <p>自动补查 {o.attempts} 次 · {date(o.last_at)} · {o.interrupted?'任务中断':results[o.result]}
          {actions[o.state]&&(o.next_at?' · 下次 '+date(o.next_at):(o.result!=='running'||!!o.interrupted)&&<strong> · 已达上限，请人工核对</strong>)}
        </p>
}

export function History({orders,canQuery,email,admin,page,requests}){
const refunds={requested:'待审核',rejected:'已退回',processing:'处理中',pending:'待确认',failed:'等待客服核查',success:'退款成功',superseded:'订单已全退'}
const history=new Map()
if(page==='mine')for(const r of requests){
  if(!history.has(r.order_id))history.set(r.order_id,[])
  history.get(r.order_id).push(r)
}
function available(o){
  const rows=history.get(o.id)||[]
  if(o.state!=='paid'||rows.some(r=>!['success','rejected'].includes(r.state)))return 0
  return o.amount-rows.reduce((sum,r)=>sum+(r.state==='success'?r.amount:0),0)
}
  return <><h2 id="orders">{page==='admin'?'最近 10 笔订单':'订单记录'}</h2>{page==='admin'&&<p><a className="current" href="/admin/orders">检索全部订单 →</a></p>}{orders.map(o=>
    <div key={o.id} className="row">
      <div><strong>{o.title||'全站月卡'}</strong>　{money(o.amount)}
        <p>{o.id} · {date(o.created)} {admin?o.email:''}</p>
        {page==='mine'&&<>
          {history.get(o.id)?.map((r,i)=><p key={i}>{date(r.created)} · {refunds[r.state]} {r.amount?money(r.amount):''} {r.note}</p>)}
          {available(o)>0&&<details>
            <summary>申请退款</summary>
            <p>申请退还剩余 {money(available(o))}。管理员可核准部分金额，累计全退将撤销本单权益。</p>
            <form method="post" action={'/refund/'+o.id}>
              <input type="hidden" name="version" value={history.get(o.id)?.length||0}/>
              <input name="reason" required maxLength={240} aria-label="退款原因" placeholder="退款原因，请勿填写敏感信息"/>
              <button>提交退款申请</button>
            </form>
          </details>}
        </>}
        {admin&&<Recovery o={o}/>}
      </div>
      <span>{orderLabels[o.state]||'待核实'}</span>
      {!!o.linked&&o.email===email&&actions[o.state]&&<a className="btn" href={'/checkout/'+o.id}>{actions[o.state]}</a>}
      {canQuery&&o.email===email&&['failed','pending','expired'].includes(o.state)&&
        <form method="post" action={'/refresh/'+o.id}><button>重新查单</button></form>}
    </div>)}</>
}
