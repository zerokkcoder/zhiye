<script setup>
const site = useSite()
const home = site.value.page === 'home'
const category = ref('')
const search = ref('')
const categories = [...new Set(site.value.courses.map(c=>c.category))]
const filtered = computed(()=>site.value.courses.filter(c=>
  (!category.value||category.value===c.category) &&
  [c.category,c.title,c.intro].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())))
</script>
<template>
  <template v-if="home">
    <section class="hero">
      <div><b class="eyebrow">ZHIYE &nbsp; / &nbsp; 互动学习</b>
        <h1>学一点，<em>练一点。</em></h1><p>从第一节免费体验开始，在每次动手练习中掌握新技能。</p>
      </div>
      <aside><strong>全站月卡</strong><span>{{ money(site.monthly) }} / 30 天</span>
        <p>畅学全部在架课程 · 到期不扣款</p>
        <BuyButton item="month" :label="site.active?'再续 30 天 →':'开通月卡 →'" />
      </aside>
    </section>
    <div class="bar"><h2>全部课程 <sup>{{ filtered.length }}</sup></h2>
      <input v-model="search" type="search" aria-label="搜索课程" placeholder="搜索课程或主题">
    </div>
    <div class="filters">
      <button v-for="cat in ['',...categories]" :key="cat" class="filter"
        :aria-pressed="category===cat" @click="category=cat">{{ cat||'全部' }}</button>
    </div>
  </template>
  <template v-else>
    <h1>我的学习</h1><p>{{ site.active?'月卡有效至 '+date(site.until):'单课买断后可长期学习。' }}</p>
  </template>
  <div class="cards">
    <a v-for="course in filtered" :key="course.id" :href="'/course/'+course.id" class="card">
      <img :src="'/static/'+course.art+'.svg'" alt="">
      <article>
        <small>{{ course.category }}　/　{{ course.owned?'已买断':site.active?'月卡可学':'首节免费' }}</small>
        <h3>{{ course.title }}</h3><p>{{ course.intro }}</p>
        <div class="bar"><strong>{{ money(course.price) }}</strong><b>查看课程 ↗</b></div>
      </article>
    </a>
  </div>
  <p v-if="!filtered.length">{{ home?'暂无匹配课程':'还没有课程，去课程广场免费试学吧。' }}</p>
</template>
