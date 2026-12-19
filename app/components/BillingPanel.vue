<script setup>
const day=ref(useSite().value.today)
const file=ref(null),busy=ref(false),error=ref('')
const report=shallowRef(null),rows=shallowRef(null)
const issues=computed(()=>rows.value?.filter(r=>r.issue)||[])
const sources={notify:'异步回调',manual:'手动查单',poll:'页面轮询',retry:'重试查单',recovery:'后台补单',refund:'售后退款'}
const outcomes={unverified:'验证失败',exception:'处理异常',unknown_order:'订单不存在',invalid:'字段无效',
  trade_mismatch:'交易号不符',amount_mismatch:'金额不符',credited:'首次入账',updated:'状态更新',
  requested:'申请退款',approve:'核准退款',rejected:'退回申请',query:'查询退款',retry:'重试退款',
  empty:'支付宝未返回退款明细',submitting:'开始提交退款',accepted:'退款请求已受理',unconfirmed:'未确认受理',
  pending:'退款待确认',success:'退款成功',failed:'未查到退款',
  unchanged:'状态未变',closed:'已关单',close_failed:'关单失败',not_found:'暂无交易',error:'查询或校验失败',waiting:'待付款'}
const yuan=n=>n==null?'':(n/100).toFixed(2)
function clear(){
  rows.value=null
  report.value=null
  error.value=''
}
async function load(){
  clear()
  busy.value=true
  try{
    const f=file.value.files[0]
    if(f?.size>5*1024*1024)throw Error('文件超过 5 MB，请使用单日明细')
    const response=await fetch('/admin/payments/'+day.value)
    if(!response.ok||response.redirected)throw Error('读取失败，请检查日期或重新登录管理员账号')
    const data=await response.json()
    if(f){
      const {readBill,compare}=await import('../billing.js')
      rows.value=compare(data.sales,readBill(await f.arrayBuffer(),day.value))
    }
    report.value=data
  }catch(e){error.value=e.code||e instanceof TypeError?'读取失败，请检查网络和 CSV 文件格式':e.message}
  finally{busy.value=false}
}
async function download(audit){
  const {csv}=await import('../billing.js')
  const table=audit?[
    ['北京时间','商户订单号','来源','网关状态','结果','原状态','新状态'],
    ...report.value.events.map(e=>[date(e.occurred),e.order_id,sources[e.source],e.gateway,outcomes[e.outcome],e.prior_state,e.final_state])
  ]:[
    ['商户订单号','本站交易号','账单交易号','本站金额（元）','账单金额（元）','核对结果'],
    ...rows.value.map(r=>[r.id,r.localTrade,r.trade,yuan(r.local),yuan(r.bill),r.issue||'一致'])
  ]
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv(table)],{type:'text/csv;charset=utf-8'}))
  a.download=(audit?'支付审计':'交易对账')+'-'+day.value+'.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
</script>
<template>
  <h2>对账与审计</h2>
  <section class="panel billing">
    <form @submit.prevent="load">
      <label>账单日（北京时间）<input v-model="day" type="date" required :disabled="busy" @change="clear"></label>
      <label>支付宝交易明细（可选）<input ref="file" type="file" accept=".csv" :disabled="busy" @change="clear"></label>
      <button :disabled="busy">{{ busy?'读取中…':'查看当日记录' }}</button>
    </form>
    <p>选择单日 CSV 可同时对账，文件仅在浏览器内处理。退款需人工复核，对账不会修改订单。</p>
    <p role="alert" v-if="error">{{ error }}</p>
    <template v-if="report">
      <h3>本站收款 {{ report.sales.length }} 笔 · ¥{{ yuan(report.sales.reduce((n,o)=>n+o.amount,0)) }}（退款前）</h3>
      <template v-if="rows">
        <p v-if="rows.every(r=>r.bill==null)">账单没有交易行，请核实文件是否完整、日期是否正确。</p>
        <strong>核对 {{ rows.length }} 行 · {{ issues.length }} 行待复核</strong>
        <button class="plain" @click="download(false)">导出完整对账单</button>
        <p v-for="(r,i) in issues.slice(0,30)" :key="i">
          {{ r.issue }} · {{ r.id }} · 本站 {{ yuan(r.local)||'—' }} 元 / 账单 {{ yuan(r.bill)||'—' }} 元
        </p>
        <p v-if="issues.length>30">仅展示前 30 行差异，请导出查看全部。</p>
      </template>
      <h3>支付审计 · {{ report.events.length }} 条
        <button class="plain" @click="download(true)">导出全部审计记录</button>
      </h3>
      <p v-for="(e,i) in report.events.slice(0,30)" :key="i">
        {{ date(e.occurred) }} · {{ sources[e.source] }} · {{ outcomes[e.outcome] }}
        {{ e.order_id }} {{ e.gateway }}
        <span v-if="e.prior_state">{{ e.prior_state }} → {{ e.final_state }}</span>
      </p>
      <small v-if="report.events.length>30">仅展示最近 30 条。</small>
    </template>
  </section>
</template>
<style scoped>
.billing form{display:flex;flex-wrap:wrap;align-items:end;gap:16px}
.billing label{display:grid;gap:6px;min-width:0}
.billing input{min-width:0;max-width:100%}
.billing p{overflow-wrap:anywhere;font-size:14px}
[role=alert]{color:#ad301c}
</style>
