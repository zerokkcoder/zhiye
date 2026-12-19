<script setup>
const {requests,demo,sandbox}=useSite().value
const labels={requested:'待审核',rejected:'已退回',processing:'处理中',pending:'待确认',failed:'未查到退款',
  success:'已退款',superseded:'订单已全退'}
</script>
<template>
  <h2 id="refunds">售后退款</h2>
  <p>显示全部待处理申请和近 30 天的处理结果。{{ sandbox?'仅退还沙箱余额。':demo?'仅模拟退款。':'核准后将向支付宝发起原路退款。' }}</p>
  <p v-if="!requests.length">暂无退款申请</p>
  <section v-for="r in requests" :key="r.id" class="row refund">
    <div>
      <strong>{{ r.title||'全站月卡' }} · {{ labels[r.state] }} {{ r.amount?money(r.amount):'' }}</strong>
      <p>{{ r.email }} · {{ date(r.created) }} · 实付 {{ money(r.total) }}</p>
      <p>订单 {{ r.order_id }}<br>退款请求 {{ r.id }}</p>
      <p>申请原因　{{ r.reason }}</p>
      <p v-if="r.note">审核意见　{{ r.note }}</p>
    </div>
    <form v-if="['requested','pending','failed','processing'].includes(r.state)" method="post" :action="'/admin/refund/'+r.id">
      <input type="hidden" name="version" :value="r.attempts">
      <template v-if="r.state==='requested'">
        <label>核准金额（元）· 最多 {{ money(r.remaining) }}
          <input name="amount" inputmode="decimal" type="number" min="0.01" step="0.01" :max="r.remaining/100" required>
        </label>
        <input name="note" maxlength="240" placeholder="审核意见，退回时必填" aria-label="审核意见">
        <label><input type="checkbox" name="confirm" value="yes" required> 已核对订单及金额，确认退款</label>
        <div>
          <button name="action" value="reject" formnovalidate class="plain">退回申请</button>
          <button name="action" value="approve">核准并退款</button>
        </div>
      </template>
      <span v-else-if="r.busy">处理中，请稍后刷新</span>
      <template v-else>
        <button name="action" value="query" formnovalidate>查询退款结果</button>
        <template v-if="r.orderState==='paid'">
          <label><input type="checkbox" name="confirm" value="yes" required> 确认按原请求号重试 {{ money(r.amount) }}</label>
          <button name="action" value="retry" class="dark">先查后重试</button>
        </template>
      </template>
    </form>
  </section>
</template>
<style scoped>
.refund form{display:grid;gap:12px;min-width:0}
.refund input{max-width:100%}
.refund input[type=checkbox]{width:auto}
</style>
