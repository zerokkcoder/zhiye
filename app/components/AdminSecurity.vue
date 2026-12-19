<script setup>
const {sessions,events,number,more}=useSite().value
const actions={live:'课程上架',offline:'课程下架',rejected:'退回课程',revoke:'撤销会话',
  refund_approve:'核准退款',refund_reject:'退回退款',refund_query:'查询退款',refund_retry:'重试退款',
  verified:'二次验证通过',denied:'二次验证失败'}
</script>
<template>
  <h1>后台安全</h1>
  <h2>有效会话</h2>
  <p>撤销后，该会话从下一次请求起失效。撤销当前会话会退出登录。</p>
  <section v-for="s in sessions" :key="s.ref" class="row">
    <div>
      <strong>{{ s.email }} {{ s.current_session?'· 当前会话':'' }}</strong>
      <p>编号 {{ s.ref.slice(0,12) }} · 登录到期 {{ date(s.expires) }}</p>
      <p v-if="s.verified_until">后台验证到期 {{ date(s.verified_until) }}</p>
    </div>
    <form method="post" :action="'/admin/revoke/'+s.ref">
      <button class="dark">{{ s.current_session?'撤销并退出':'撤销会话' }}</button>
    </form>
  </section>
  <h2>管理操作记录</h2>
  <p v-if="!events.length">本页没有操作记录</p>
  <section v-for="e in events" :key="e.id" class="row">
    <div><strong>{{ actions[e.action] }} · {{ e.target }}</strong>
      <p>{{ date(e.occurred) }} · {{ e.actor }}</p>
      <p v-if="e.detail">{{ e.detail }}</p>
    </div>
  </section>
  <p>
    <a v-if="number>1" :href="'/admin/security?page='+(number-1)">上一页</a>
    第 {{ number }} 页
    <a v-if="more" :href="'/admin/security?page='+(number+1)">下一页</a>
  </p>
</template>
