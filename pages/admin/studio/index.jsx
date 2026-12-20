import {useState} from 'react'
import {page} from '../../../server/http.js'
import {examples,promptFor} from '../../../studio/prompts.js'

export const getServerSideProps=page('studio',undefined,'staff')

import {StudioNav} from '../../../components/StudioNav'

export default function Studio(){
  const [fields,setFields]=useState(examples[0])
  const [step,setStep]=useState(0)
  const [answer,setAnswer]=useState('')
  const [message,setMessage]=useState('')
  const clean=fields.map(x=>x.trim())
  const slug=clean[0],dir='./private/'+slug
  const valid=/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)&&!/^(admin|con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(slug)
  const ready=valid&&clean.every(Boolean)
  const prompt=ready?promptFor(clean,step):''
  async function copy(){
    try{await navigator.clipboard.writeText(prompt);setMessage('已复制')}
    catch{document.querySelector('#prompt').select();setMessage('已选中，请使用系统复制快捷键')}
  }
  return <div className="editor">
    <StudioNav/>
    <h1>制课工作坊</h1>
    <p>把一个能检验的学习成果做成互动课程。下面的内容只在本页生成，刷新或离开前请复制保存。</p>
    <section>
      <h2>01　定义学习成果</h2>
      <label>选择主题　<select onChange={e=>{setFields(examples[e.target.selectedIndex]);setStep(0);setMessage('')}}>
        {['摄影','编程','英语','自定义'].map(x=><option key={x}>{x}</option>)}
      </select></label>
      {['课程标识 slug','目标学员','学完能做到','练习怎样反馈'].map((label,i)=>
        <label key={label}>{label}<input id={i===0?'slug':undefined} maxLength={i===0?60:500} value={fields[i]}
          onChange={e=>{setFields(fields.map((v,j)=>i===j?e.target.value:v));setMessage('')}}/></label>)}
      {!ready&&<p role="alert">{valid?'请填写学员、成果和反馈方式。':'请用小写英文、数字和单个短横线组成标识，避开系统和站点保留名。'}</p>}
    </section>
    <section>
      <h2>02　创建课程与试学</h2>
      <p>新课程在本机项目根目录执行。修订课程直接打开原目录。</p>
      <pre id="create">{valid?'npm run course:new -- '+slug:''}</pre>
      <p>用助手打开 {valid?dir:'课程目录'}，在支持斜杠命令的工具中发送起课提示词。Codex 可选择 $teach 并粘贴正文。</p>
      <div className="filters">{['起课','试学后续课','整理发布稿'].map((x,i)=>
        <button className="filter" aria-pressed={step===i} key={x} onClick={()=>{setStep(i);setMessage('')}}>{x}</button>)}</div>
      <textarea id="prompt" aria-label="制课提示词" value={prompt} readOnly rows={9}/>
      <button id="copy" disabled={!ready} onClick={copy}>{message||'复制提示词'}</button>
      <p>故意答错一次，再按提示重试。将实际卡点填入续课提示词。<a href="/admin/studio/lesson">试做练习样板 ↗</a></p>
    </section>
    <section>
      <h2>03　检查与审核</h2>
      <p>回到项目根目录，先预检价格、试听顺序和课件。此命令不会写入数据库。</p>
      <pre id="check">{valid?'npm run course:check -- '+dir:''}</pre>
      <p>核实定价、授权和目标数据库，首次提交使用以下命令。换版请按<a href="/admin/studio/publish">上架速查表</a>指定最新编号。</p>
      <pre id="submit">{valid?'npm run import -- '+dir:''}</pre>
      <h3>旧课修订时，如何让买断学员继续学习？</h3>
      <div className="filters">
        <button className="filter" onClick={()=>setAnswer('新标识会创建另一门课程，原有订单无法继承。')}>更换标识，重新提交</button>
        <button className="filter" onClick={()=>setAnswer('正确。新版本先待审，审核上架后原买断权益继续有效。')}>保留标识，重新提交</button>
      </div><p aria-live="polite">{answer}</p>
    </section>
  </div>
}
