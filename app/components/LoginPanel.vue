<script setup>
const site = useSite()
</script>
<template>
  <section class="panel"><h2>{{ site.adminLogin?'管理员登录':'登录知页' }}</h2>
    <p v-if="site.adminLogin && site.email && !site.admin">当前账号没有管理权限，请切换到管理员账号。<a href="/mine">返回我的学习</a></p>
    <template v-if="site.demo">
      <p v-if="!site.adminLogin">{{ site.sandbox?'选择学员体验后，用支付宝沙箱客户端扫码。':'本机演示，所有订单均为模拟。' }}</p>
      <form :action="site.adminLogin?'/login?admin=1':'/login'" method="post">
        <button v-if="!site.adminLogin" name="email" value="student@example.com">学员体验</button>
        <button class="dark" name="email" value="admin@example.com">管理员体验</button>
      </form>
    </template>
    <template v-else-if="site.address">
      <p>已发送至 {{ site.address }}</p>
      <form :action="site.adminLogin?'/verify?admin=1':'/verify'" method="post">
        <input type="hidden" name="email" :value="site.address">
        <input required name="code" inputmode="numeric" placeholder="六位验证码" autocomplete="one-time-code">
        <button>确认登录</button>
      </form>
    </template>
    <form v-else :action="site.adminLogin?'/login?admin=1':'/login'" method="post">
      <input required type="email" name="email" placeholder="你的邮箱地址">
      <button>获取验证码</button>
    </form>
    <p>继续即表示同意<a href="/terms">服务条款与隐私说明</a></p>
  </section>
</template>
