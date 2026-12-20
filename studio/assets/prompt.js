const examples=[
 ['water-motion','刚买相机的新手','用两张同机位照片展示快门对水流的影响','给出拍摄清单和判断拖影的标准'],
 ['grid-cards','懂 HTML 的初学者','用 CSS Grid 完成一个随屏幕变宽自动分栏的课程列表','让学员调整列宽并实时展示结果'],
 ['order-in-english','第一次出国的游客','用英语完成点餐、改餐和外带确认','模拟店员追问，逐句解释表达差异'],
 ['','','','']
]
const find=selector=>document.querySelector(selector)
const fields=[...document.querySelectorAll('input')]
const steps=[...document.querySelectorAll('[data-step]')]
const select=find('select'),out=find('textarea'),copy=find('#copy')
let step=0
function refresh(){
 const [slug,audience,goal,feedback]=fields.map(x=>x.value.trim())
 const valid=/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)&&!/^(admin|con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(slug)
 const dir='./private/'+slug
 find('#dir').textContent=valid?dir:'课程目录'
 find('#create').textContent=valid?'npm run course:new -- '+slug:''
 find('#check').textContent=valid?'npm run course:check -- '+dir:''
 find('#submit').textContent=valid?'npm run import -- '+dir:''
 const ready=valid&&audience&&goal&&feedback
 find('#error').textContent=!valid?'请用小写英文、数字和单个短横线组成标识，避开系统和站点保留名。':!ready?'请补齐学员、成果和反馈方式。':''
 copy.disabled=!ready
 copy.textContent='复制提示词'
 steps.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===step)))
 const limits='复用 assets/base.css 和 assets/check.js，参考 reference/lesson.html。共享文件每个最多 1 MB，内嵌后单课最多 2 MB，全课最多 20 MB。用普通 JS 注册事件，离线运行，禁用网络请求、远程资源、行内事件属性、表单、跳转和嵌套页面。'
 const prompts=[
  '/teach 请用中文教我。我的目标学员是'+audience+'，学完要能'+goal+'。练习反馈方式为'+feedback+'。我会把试学内容改编成可出售的互动课。先确认我的起点，写入 MISSION.md，在 RESOURCES.md 记录可核查的一手资料和适用范围。规划至少两节短课，本次只生成 lessons/0001-start.html 作为免费试听。教一个技能，提供一个可独立完成的小任务、错误原因、重试机会和来源。'+limits,
  '/teach 我的真实试做结果是【填写操作、错误和卡点】。请查看 MISSION.md、RESOURCES.md、已有课时和学习记录。只记录实际反馈，先修订上一课。下一课先让学员回忆方法，再换一个场景独立完成任务。沿用四位递增编号，第二节用 lessons/0002-practice.html。提供即时反馈、重试和一手来源。'+limits,
  '请把试学内容整理为拾页发布稿。保持 course.json 的 slug 为 '+slug+'。按教学顺序填写实际课时文件名和标题，首节免费。补齐标题、分类、简介和封面编号。先向我确认人民币售价，再填写整数分 priceFen。把必要速查信息并入课内，去除本地跨页链接、个人经历、学习记录和未授权内容，保留可核查的 HTTP 或 HTTPS 来源。列出仍需人工核对的事项，不执行导入或上架。'+limits
 ]
 out.value=ready?prompts[step]:''
}
select.onchange=()=>{
 fields.forEach((field,i)=>field.value=examples[select.selectedIndex][i])
 step=0
 refresh()
}
fields.forEach(x=>x.oninput=refresh)
steps.forEach((button,i)=>button.onclick=()=>{step=i;refresh()})
select.onchange()
copy.onclick=async()=>{
 out.select()
 try{await navigator.clipboard.writeText(out.value);copy.textContent='已复制'}
 catch{copy.textContent='已选中，请使用系统复制快捷键'}
}
document.querySelectorAll('[data-result]').forEach(b=>b.onclick=()=>find('#result').textContent=b.dataset.result)
