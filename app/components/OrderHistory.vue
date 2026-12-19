<script setup>
const {orders,canQuery,email,admin} = useSite().value
const labels = {paid:'已付款',pending:'未确认付款',closed:'已关闭'}
</script>
<template>
  <h2>订单记录</h2>
  <div v-for="o in orders" :key="o.id" class="row">
    <div><strong>{{ o.title||'全站月卡' }}</strong>　{{ money(o.amount) }}
      <p>{{ o.id }} · {{ date(o.created) }} {{ admin?o.email:'' }}</p>
    </div>
    {{ labels[o.state] }}
    <a v-if="o.resumable&&o.email===email&&o.state==='pending'" class="btn" :href="'/checkout/'+o.id">继续支付</a>
    <form v-if="canQuery&&o.email===email&&o.state==='pending'" method="post" :action="'/refresh/'+o.id">
      <button>重新查单</button>
    </form>
  </div>
</template>
