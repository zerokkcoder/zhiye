<script setup>
const {orders,canQuery,email,admin} = useSite().value
const labels = {preparing:'正在生成付款码',failed:'预下单失败',pending:'等待付款',
  expired:'付款码已过期',closed:'交易已关闭',paid:'已付款',refunded:'已全额退款'}
const actions = {preparing:'查看进度',failed:'重试付款',pending:'继续支付',expired:'查看订单'}
</script>
<template>
  <h2>订单记录</h2>
  <div v-for="o in orders" :key="o.id" class="row">
    <div><strong>{{ o.title||'全站月卡' }}</strong>　{{ money(o.amount) }}
      <p>{{ o.id }} · {{ date(o.created) }} {{ admin?o.email:'' }}</p>
    </div>
    <span>{{ labels[o.state]||'待核实' }}</span>
    <a v-if="o.linked&&o.email===email&&actions[o.state]" class="btn" :href="'/checkout/'+o.id">{{ actions[o.state] }}</a>
    <form v-if="canQuery&&o.email===email&&['failed','pending','expired'].includes(o.state)" method="post" :action="'/refresh/'+o.id">
      <button>重新查单</button>
    </form>
  </div>
</template>
