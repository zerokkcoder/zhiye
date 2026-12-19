<script setup>
const site = useSite()
if (!site.value) throw createError({statusCode:404, statusMessage:'Not Found'})
useHead({title:site.value.course ? site.value.course.title+' · 知页' : '知页 · 互动课程'})
</script>

<template>
  <header><nav>
    <a href="/" class="brand"><i></i>知页</a>
    <a href="/" :class="{current:site.page==='home'}">课程广场</a>
    <a href="/mine">我的学习</a>
    <a v-if="site.admin" href="/admin">管理后台</a>
    <span class="fill"></span>
    <template v-if="site.email">
      <small class="identity">{{ site.admin?'管理员':site.email }}</small>
      <form method="post" action="/logout"><button class="plain">退出</button></form>
    </template>
    <a v-else class="btn dark" href="/login">登录 ↗</a>
  </nav></header>
  <main>
    <div v-if="site.sandbox" class="row">
      <strong>支付宝沙箱 · 仅限沙箱买家使用虚拟余额</strong>
      <span>{{ site.enabled?'本地密钥格式检查通过 · 下单时连接沙箱':'请填写 private/sandbox/config.env 中的 APP_ID 和 ALIPAY_PUBLIC_KEY，保存后刷新。' }}</span>
    </div>
    <CourseCatalog v-if="site.page==='home'||site.page==='mine'" />
    <CourseDetail v-else-if="site.page==='detail'" />
    <LoginPanel v-else-if="site.page==='login'" />
    <ReviewQueue v-else-if="site.page==='admin'" />
    <CheckoutPanel v-else-if="site.page==='checkout'" />
    <TermsPanel v-else-if="site.page==='terms'" />
    <RefundPanel v-if="site.page==='admin'" />
    <BillingPanel v-if="site.page==='admin'" />
    <OrderHistory v-if="site.orders" />
  </main>
  <footer>知页　{{ site.sandbox?'支付宝沙箱':site.demo?'本机演示 · 模拟支付':'' }}
    <a href="/terms">服务条款与隐私说明</a>　{{ site.support }}
  </footer>
</template>
