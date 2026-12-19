const examples=[
 ['刚买相机的新手','用两张同机位照片展示快门对水流的影响','给出拍摄清单和判断拖影的标准'],
 ['懂 HTML 的初学者','用 CSS Grid 完成一个随屏幕变宽自动分栏的课程列表','让学员调整列宽并实时展示结果'],
 ['第一次出国的游客','用英语完成点餐、改餐和外带确认','模拟店员追问，逐句解释表达差异']
]
const fields=[...document.querySelectorAll('input')]
const select=document.querySelector('select'),out=document.querySelector('textarea')
function refresh(){
 const [a,b,c]=fields.map(x=>x.value.trim())
 out.value='/teach 请用中文教我。我代表的目标学员是'+a+'。最终要能'+b+'。练习方式为'+c+'。我会把试学成熟的内容改编为公开销售的互动课程。请先确认起点和目标，找可信的一手资料，规划 4 个递进的短课，每课只完成一个任务。这次只生成第一节 HTML 试听课，含独立小成果和即时反馈，样式和交互放在 assets。'
 out.value+='课件须离线运行，使用 ../assets/ 下的 CSS 和普通 JS，在脚本中注册事件。不要使用远程资源、网络请求、页面跳转、表单提交或嵌套 iframe。参考网址供复制，图片使用 Base64 位图。每个共享文件不超过 1 MB，内嵌后每课不超过 2 MB，全课不超过 20 MB。'
}
select.onchange=()=>{fields.forEach((x,i)=>x.value=examples[select.selectedIndex][i]);refresh()}
fields.forEach(x=>x.oninput=refresh)
select.onchange()
document.querySelector('button').onclick=async e=>{
 const b=e.currentTarget
 out.select()
 try{await navigator.clipboard.writeText(out.value);b.textContent='已复制'}catch{b.textContent='已选中，按 Ctrl+C 复制'}
}
document.querySelectorAll('[data-result]').forEach(b=>b.onclick=()=>document.querySelector('#result').textContent=b.dataset.result)
