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
    <a v-if="site.admin||site.needsVerification" href="/admin">管理后台</a>
    <a v-if="site.admin" href="/admin/security">后台安全</a>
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
    <section v-else-if="site.page==='verifyAdmin'" class="panel">
      <h2>管理员二次验证</h2>
      <template v-if="site.configured">
        <p>请输入验证器中的六位动态码。通过后可管理本站 30 分钟。</p>
        <p v-if="site.failed" role="alert">动态码无效或已使用，请使用新动态码。连续失败 5 次需等待 5 分钟。</p>
        <form method="post" action="/admin/verify">
          <input required inputmode="numeric" autocomplete="one-time-code" name="code" pattern="[0-9]{6}" maxlength="6" placeholder="六位动态码">
          <button>验证并进入后台</button>
        </form>
      </template>
      <p v-else>尚未配置管理员验证器，请联系站点运维人员完成绑定。</p>
    </section>
    <AdminSecurity v-else-if="site.page==='security'" />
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
