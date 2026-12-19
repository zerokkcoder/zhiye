<script setup>
const {orders,canQuery,email,admin} = useSite().value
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
