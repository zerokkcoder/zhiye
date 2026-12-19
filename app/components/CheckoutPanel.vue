<script setup>
const {id,title,amount,qr,sandbox,canQuery,waiting,failed,expired,remaining,item} = useSite().value
const seconds=ref(remaining)
const countdown=computed(()=>Math.floor(seconds.value/60)+':'+String(seconds.value%60).padStart(2,'0'))
const message=ref('正在等待支付宝确认…')
const messages={waiting:'已查到交易，等待买家付款。',not_found:'暂未查到交易。如已付款，请勿重复支付。',error:'查单失败，正在重试。请勿重复支付。'}
let timer, clock, end, nextQuery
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
    if(['paid','closed','refunded'].includes(order.state))return location.replace('/mine')
    if(query)message.value=messages[order.gateway]||'正在确认交易状态…'
  }catch{message.value=messages.error}
  if(abort.signal.aborted)return
  const delay=sandbox?5000:3000
  if(Date.now()+delay<end)timer=setTimeout(poll,delay)
}
async function tick(){
  seconds.value=Math.max(0,Math.ceil((end-Date.now())/1000))
  if(seconds.value)return
  clearInterval(clock)
  clearTimeout(timer)
  if(canQuery){
    nextQuery=0
    await poll()
  }
}
onMounted(()=>{
  if(waiting){
    timer=setTimeout(()=>location.reload(),1500)
    return
  }
  if(expired||failed)return
  nextQuery=Date.now()+15000
  end=Date.now()+remaining*1000
  clock=setInterval(tick,1000)
  if(qr)timer=setTimeout(poll,3000)
})
onBeforeUnmount(()=>{clearInterval(clock);clearTimeout(timer);abort.abort()})
</script>
<template>
  <section class="panel">
    <h2>{{ title }}　{{ money(amount) }}</h2><small>订单号 {{ id }}</small>
    <p v-if="waiting" role="status">正在生成付款码，页面会自动刷新。</p>
    <template v-else-if="failed||expired||seconds===0">
      <p role="status">{{ failed?'预下单失败，未获取到付款码。':'付款码已过期，请勿使用旧码付款。' }}</p>
      <p v-if="canQuery">如果已付款，请先查单，避免重复付款。</p>
      <form v-if="canQuery" method="post" :action="'/refresh/'+id"><button class="dark">重新查单</button></form>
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
    <p v-if="seconds>0&&!waiting&&!failed">剩余支付时间 {{ countdown }}</p>
    <p v-if="canQuery&&qr&&seconds>0" role="status">{{ message }}</p>
    <p><a href="/mine">查看订单</a></p>
  </section>
</template>
