<script setup>
const {orders,canQuery,email,admin,page,requests} = useSite().value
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
const labels = {preparing:'正在生成付款码',failed:'预下单失败',pending:'等待付款',
  expired:'付款码已过期',closed:'交易已关闭',paid:'已付款',refunded:'已全额退款'}
const actions = {preparing:'查看进度',failed:'重试付款',pending:'继续支付',expired:'查看订单'}
const results = {running:'查单中',waiting:'等待买家付款',not_found:'支付宝暂无交易',
  error:'网关或交易校验失败',exception:'请求或处理异常',checked:'已确认',unchanged:'订单已处理'}
</script>
<template>
  <h2>订单记录</h2>
  <div v-for="o in orders" :key="o.id" class="row">
    <div><strong>{{ o.title||'全站月卡' }}</strong>　{{ money(o.amount) }}
      <p>{{ o.id }} · {{ date(o.created) }} {{ admin?o.email:'' }}</p>
      <template v-if="page==='mine'">
        <p v-for="(r,i) in history.get(o.id)" :key="i">
          {{ date(r.created) }} · {{ refunds[r.state] }} {{ r.amount?money(r.amount):'' }} {{ r.note }}
        </p>
        <details v-if="available(o)>0">
          <summary>申请退款</summary>
          <p>申请退还剩余 {{ money(available(o)) }}。管理员可核准部分金额，累计全退将撤销本单权益。</p>
          <form method="post" :action="'/refund/'+o.id">
            <input type="hidden" name="version" :value="history.get(o.id)?.length||0">
            <input name="reason" required maxlength="240" aria-label="退款原因" placeholder="退款原因，请勿填写敏感信息">
            <button>提交退款申请</button>
          </form>
        </details>
      </template>
      <p v-if="admin && o.attempts">
        自动补查 {{ o.attempts }} 次 · {{ date(o.last_at) }} · {{ o.interrupted?'任务中断':results[o.result] }}
        <template v-if="actions[o.state]">
          <template v-if="o.next_at"> · 下次 {{ date(o.next_at) }}</template>
          <strong v-else-if="o.result!=='running'||o.interrupted"> · 已达上限，请人工核对</strong>
        </template>
      </p>
    </div>
    <span>{{ labels[o.state]||'待核实' }}</span>
    <a v-if="o.linked&&o.email===email&&actions[o.state]" class="btn" :href="'/checkout/'+o.id">{{ actions[o.state] }}</a>
    <form v-if="canQuery&&o.email===email&&['failed','pending','expired'].includes(o.state)" method="post" :action="'/refresh/'+o.id">
      <button>重新查单</button>
    </form>
  </div>
</template>
