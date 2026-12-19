<script setup>
const {course,lessons,num} = useSite().value
const path = '/course/'+course.id+'/'
</script>
<template>
  <a href="/">← 课程广场</a>
  <h2>{{ course.title }}</h2><p>{{ course.intro }}</p>
  <div class="study">
    <section class="list">
      <BuyButton v-if="!course.owned&&course.status==='live'" :item="course.id" :label="money(course.price)+' 买断课程'" />
      <h3>课程目录</h3>
      <template v-for="lesson in lessons" :key="lesson.num">
        <a v-if="lesson.num===1||course.access" :class="{current:lesson.num===num}" :href="path+lesson.num">
          {{ lesson.num }}. {{ lesson.title }}{{ lesson.num===1?' · 免费':'' }}
        </a>
        <p v-else>{{ lesson.num }}. {{ lesson.title }} · 付费</p>
      </template>
    </section>
    <iframe v-if="num" title="互动课件" sandbox="allow-scripts" referrerpolicy="no-referrer" :src="'/content/'+course.id+'/'+num"></iframe>
    <section v-else><img :src="'/static/'+course.art+'.svg'" alt="">
      <p><a class="btn" :href="path+1">开始第一课 →</a></p>
    </section>
  </div>
</template>
