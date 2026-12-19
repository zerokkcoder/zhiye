<script setup>
defineProps({item:[Number,String], label:String})
const site = useSite()
const busy = ref(false)
const reset = ()=>{busy.value=false}
onMounted(()=>window.addEventListener('pageshow',reset))
onBeforeUnmount(()=>window.removeEventListener('pageshow',reset))
</script>
<template>
  <a v-if="!site.email" href="/login" class="btn">{{ label }}</a>
  <form v-else method="post" :action="'/buy/'+item" @submit="busy=true">
    <input v-if="item==='month'" type="hidden" name="renewFrom" :value="site.until">
    <button :disabled="busy||!site.enabled">{{ !site.enabled?'暂未开放购买':busy?'正在下单…':label }}</button>
  </form>
</template>
