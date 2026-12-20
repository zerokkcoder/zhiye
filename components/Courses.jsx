import {loginUrl} from './links'
import {useState} from 'react'
import {Buy,money,date} from './Orders'

export function Catalog(site){
  const home=site.page==='home'
  const [category,setCategory]=useState(''),[search,setSearch]=useState('')
  const categories=[...new Set(site.courses.map(c=>c.category))]
  const filtered=site.courses.filter(c=>(!category||category===c.category)&&
    [c.category,c.title,c.intro].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  return <>
    {home?<><section className="hero">
      <div><b className="eyebrow">SHIYE &nbsp; / &nbsp; 互动学习</b>
        <h1>学一点，<em>练一点。</em></h1><p>从第一节免费体验开始，在每次动手练习中掌握新技能。</p>
      </div>
      <aside><strong>全站月卡</strong><span>{money(site.monthly)} / 30 天</span>
        <p>畅学全部在架课程 · 到期不扣款</p>
        <Buy site={site} item="month" label={site.active?'再续 30 天 →':'开通月卡 →'}/>
      </aside>
    </section>
    <div className="bar"><h2>全部课程 <sup>{filtered.length}</sup></h2>
      <input type="search" aria-label="搜索课程" placeholder="搜索课程或主题" value={search} onChange={e=>setSearch(e.target.value)}/>
    </div>
    <div className="filters">{['',...categories].map(cat=>
      <button key={cat} className="filter" aria-pressed={category===cat} onClick={()=>setCategory(cat)}>{cat||'全部'}</button>)}
    </div></>:<><h1>我的学习</h1><p>{site.active?'月卡有效至 '+date(site.until):'单课买断后可长期学习。'}</p></>}
    <div className="cards">{filtered.map(c=>
      <a key={c.id} href={'/course/'+c.id} className="card">
        <img src={'/static/'+c.art+'.svg'} alt=""/>
        <article><small>{c.category}　/　{c.owned?'已买断':site.active?'月卡可学':'首节免费'}</small>
          <h3>{c.title}</h3><p>{c.intro}</p>
          <div className="bar"><strong>{money(c.price)}</strong><b>查看课程 ↗</b></div>
        </article>
      </a>)}</div>
    {!filtered.length&&<p>{home?'暂无匹配课程':'还没有课程，去课程广场免费试学吧。'}</p>}
  </>
}

export function Detail(site){
  const {course:c,lessons,num}=site,path='/course/'+c.id+'/'
  return <><a href="/">← 课程广场</a><h2>{c.title}</h2><p>{c.intro}</p>
    <div className="study">
      <section className="list">
        {!c.owned&&c.status==='live'&&<Buy site={site} item={c.id} label={money(c.price)+' 买断课程'}/>}
        <h3>课程目录</h3>
        {lessons.map(l=>l.num===1||c.access?
          <a key={l.num} className={l.num===num?'current':''} href={path+l.num}>{l.num+'. '+l.title+(l.num===1?' · 免费':'')}</a>:
          <p key={l.num}>{l.num+'. '+l.title+' · 付费'}</p>)}
      </section>
      {num?<iframe title="互动课件" sandbox="allow-scripts" referrerPolicy="no-referrer" src={'/content/'+c.id+'/'+num}/>:
        <section><img src={'/static/'+c.art+'.svg'} alt=""/><p><a className="btn" href={path+1}>开始第一课 →</a></p></section>}
    </div></>
}

function Code({placeholder}){
  return <input required name="code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" placeholder={placeholder} autoComplete="one-time-code"/>
}

export function Login({adminLogin,email,admin,address,returnTo}){
  const suffix=adminLogin?'?admin=1':loginUrl(returnTo).slice('/login'.length)
  return <section className="panel"><h2>{adminLogin?'管理员登录':'登录拾页'}</h2>
    {returnTo?.startsWith('/course/')&&<p>登录后返回原课程，确认购买前不会下单。</p>}
    {adminLogin&&email&&!admin&&<p>当前账号没有管理权限，请切换到管理员账号。<a href="/mine">返回我的学习</a></p>}
    {address?<><p>已发送至 {address}。验证码 10 分钟内有效，重新发送后请使用最新验证码。</p>
      <form action={'/verify'+suffix} method="post">
        <input type="hidden" name="email" value={address}/><Code placeholder="六位验证码"/><button>确认登录</button>
      </form>
      <form action={'/login'+suffix} method="post">
        <input type="hidden" name="email" value={address}/><button className="plain">重新发送验证码</button>
        <a href={'/login'+suffix}>更换邮箱</a>
      </form></>:<form action={'/login'+suffix} method="post">
        <input required type="email" name="email" placeholder="你的邮箱地址"/><button>获取验证码</button>
      </form>}
    <p>继续即表示同意<a href="/terms">服务条款与隐私说明</a></p>
  </section>
}

export function Verify({configured,failed}){
  return <section className="panel"><h2>管理员二次验证</h2>
    {configured?<><p>请输入验证器中的六位动态码。通过后可管理本站 30 分钟。</p>
      {failed&&<p role="alert">动态码无效或已使用，请使用新动态码。连续失败 5 次需等待 5 分钟。</p>}
      <form method="post" action="/admin/verify"><Code placeholder="六位动态码"/><button>验证并进入后台</button></form></>:
      <p>尚未配置管理员验证器，请联系站点运维人员完成绑定。</p>}
  </section>
}

export function Terms({support}){
  return <section className="panel"><h2>服务条款与隐私说明</h2>
    <p>单课买断后可长期访问该课程，下架后仍可从「我的学习」进入。月卡自付款确认起生效，续费在现有期限上增加 30 天，仅含在架课程，不自动续费。</p>
    <p>单课和月卡均可在「我的学习」按订单申请退还剩余全款。管理员逐笔审核，可核准全额或部分金额。部分退款保留权益，累计全额退款后撤销该笔买断或扣除该笔月卡，其他买断和续费仍有效。退款按适用法律及订单履行情况处理。</p>
    <p>课件仅供本人学习。支付异常、退款异议、账号注销或数据更正请联系 {support}，并提供订单号。</p>
    <p>我们使用邮箱发送登录验证码，以会话 Cookie 维持一天登录状态，并保存订单号、交易号、金额与购买记录以提供课程和处理售后。邮件服务商负责投递验证码，支付宝处理付款。请勿向客服提供验证码或支付密码。</p>
  </section>
}
