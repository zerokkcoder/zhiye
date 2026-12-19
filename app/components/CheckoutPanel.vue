<script setup>
const {id,title,amount,qr,sandbox,canQuery,waiting,expired,remaining,item} = useSite().value
const message=ref('正在等待支付宝确认…')
const messages={waiting:'已查到交易，等待买家付款。',not_found:'暂未查到交易。如已付款，请勿重复支付。',error:'查单失败，正在重试。请勿重复支付。'}
let timer, end, nextQuery
const abort=new AbortController()
async function poll(){
  try{
    const query=sandbox||Date.now()>=nextQuery
    if(query)nextQuery=Date.now()+30000
    const r=await fetch((query?'/refresh/':'/status/')+id,{
      method:query?'POST':'GET',headers:{Accept:'application/json'},signal:abort.signal})
    if(r.redirected)return location.replace('/mine')
    if(!r.ok)throw Error('查单失败')
    const order=await r.json()
    if(order.state!=='pending')return location.replace('/mine')
    if(query)message.value=messages[order.gateway]||'正在确认交易状态…'
  }catch{message.value=messages.error}
  if(abort.signal.aborted)return
  if(Date.now()<end)timer=setTimeout(poll,sandbox?5000:3000)
  else location.replace('/mine')
}
onMounted(()=>{
  if(waiting){
    timer=setTimeout(()=>location.reload(),1500)
    return
  }
  if(!qr)return
  nextQuery=Date.now()+15000
  end=Date.now()+remaining*1000
  timer=setTimeout(poll,3000)
})
onBeforeUnmount(()=>{clearTimeout(timer);abort.abort()})
</script>
<template>
  <section class="panel">
    <h2>{{ title }}　{{ money(amount) }}</h2><small>订单号 {{ id }}</small>
    <p v-if="waiting" role="status">正在生成付款码，页面会自动刷新。</p>
    <template v-else-if="expired">
      <p>付款码暂不可用。如果已扫码，请先查单，避免重复付款。</p>
      <BuyButton :item="item" label="重试原订单" />
    </template>
    <template v-else-if="qr">
      <p>支付宝当面付 · 请使用{{ sandbox?'支付宝沙箱客户端（沙箱买家）':'支付宝' }}扫码。付款确认后自动跳转。</p>
      <img width="240" :data-sandbox="String(sandbox)" :data-order="id" :src="qr" alt="支付宝付款码">
    </template>
    <template v-else>
      <p>仅本机演示，不会真实扣款。</p>
      <form method="post" :action="'/simulate/'+id"><button>模拟支付成功</button></form>
    </template>
    <p v-if="canQuery&&qr" role="status">{{ message }}</p>
    <p><a href="/mine">查看订单</a></p>
  </section>
</template>
