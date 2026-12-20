import {coursePath,loginUrl} from '../components/links'
import Head from 'next/head'
import {History} from '../components/Orders'
import '../components/site.css'

export default function Application({Component,pageProps}){
  const {site}=pageProps
  if(!site)return <Component {...pageProps}/>
  return <>
    <Head>
      <title>{site.course?site.course.title+' · 拾页':'拾页 · 互动课程'}</title>
      <link rel="icon" href="/static/favicon.svg"/>
    </Head>
    <header><nav>
      <a href="/" className="brand"><i/>拾页</a>
      <a href="/" className={site.page==='home'?'current':''}>课程广场</a>
      <a href="/mine">我的学习</a>
      {(site.admin||site.needsVerification)&&<a href="/admin">管理后台</a>}
      {site.admin&&<a href="/admin/security">后台安全</a>}
      <span className="fill"/>
      {site.email?<><small className="identity">{site.admin?'管理员':site.email}</small>
        <form method="post" action="/logout"><button className="plain">退出</button></form>
      </>:<a className="btn dark" href={loginUrl(site.returnTo||coursePath(site))}>登录 ↗</a>}
    </nav></header>
    <main>
      <Component {...site}/>
      {site.orders&&<History {...site}/>}
      {site.page==='mine'&&<p><a className="current" href="/terms#support">退款与售后</a>　<a className="current" href="/terms#privacy">隐私与账号</a></p>}
    </main>
    <footer>拾页　<a href="/terms">服务条款与隐私说明</a>　<a href="/terms#support">退款与售后</a>
      {site.support&&<>　客服 <a href={'mailto:'+site.support}>{site.support}</a></>}
    </footer>
  </>
}
