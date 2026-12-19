<script setup>
const {courses} = useSite().value
const labels = {pending:'待审核',live:'已上架',offline:'已下架',rejected:'已退回'}
</script>
<template>
  <h2>课程审核</h2><p>点击标题预览全部课时。同一课程的新版本通过后会替换旧版。</p>
  <div v-for="row in courses" :key="row.id" class="row">
    <div><small>#{{ row.id }}　{{ labels[row.status] }} · {{ money(row.price) }}</small>
      <h3><a :href="'/course/'+row.id">{{ row.title }} ↗</a></h3>
      {{ row.reason }} <small>{{ row.reviewer }}</small>
    </div>
    <form v-if="row.status!=='rejected'" :action="'/review/'+row.id" method="post">
      <input name="reason" maxlength="300" placeholder="审核意见（退回必填）">
      <button v-if="row.status==='live'" name="status" value="offline" class="dark">下架</button>
      <template v-else>
        <button name="status" value="rejected" class="dark">退回</button>
        <button name="status" value="live">审核上架</button>
      </template>
    </form>
  </div>
</template>
