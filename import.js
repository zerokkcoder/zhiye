import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { database } from './db.js'
import { styleText } from 'node:util'

export async function submit(db, dir) {
  const read=name=>readFileSync(join(dir,name),'utf8')
  const c=JSON.parse(read('course.json'))
  const valid=(v,max)=>typeof v==='string' && v.trim() && v.length<=max
  if(!valid(c.slug,60)||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug)
    ||!valid(c.title,50)||!valid(c.intro,240)||!valid(c.category,12)
    ||!Number.isSafeInteger(c.priceFen)||c.priceFen<1||c.priceFen>10000000
    ||![1,2,3].includes(c.art)||!Array.isArray(c.lessons)||c.lessons.length<2)
    throw Error('课程信息无效，请参考 examples 中的 course.json，至少两课')
  return db.transaction(async tx=>{
    const id=(await tx.run('INSERT INTO courses(slug,title,category,intro,price,art) VALUES(?,?,?,?,?,?)',
      c.slug,c.title,c.category,c.intro,c.priceFen,c.art)).insertId
    for(const [i,{file,title}] of c.lessons.entries()){
      if(!valid(title,80)||!valid(file,128)||!/^\d{4}-[a-z0-9-]+\.html$/.test(file))
        throw Error('课时标题或文件名无效')
      const html=read('lessons/'+file).replace(/<link rel="stylesheet" href="\.\.\/assets\/([\w.-]+\.css)"\s*\/?>/g,
        (_,f)=>'<style>'+read('assets/'+f)+'</style>')
        .replace(/<script src="\.\.\/assets\/([\w.-]+\.js)"><\/script>/g,
        (_,f)=>'<script>'+read('assets/'+f)+'</script>')
      if(!html.trim()||html.length>2000000||/<(?:link|script|img|video|audio|source)\b[^>]*\s(?:src|href)\s*=\s*["']?(?!data:)/i.test(html.replace(/src=["']data:/gi,'embedded=')))
        throw Error('课件为空、过大或包含外部依赖，检查 '+file)
      await tx.run('INSERT INTO lessons VALUES(?,?,?,?)',id,i+1,title,html)
    }
    return id
  })
}
if(import.meta.main){
  const args=process.argv.slice(2)
  const demo=args[0]==='--demo'
  if(demo)args.shift()
  if(!args.length) throw Error('请提供课程目录')
  const db=await database(demo?'demo':'production')
  try{for(const dir of args) console.log(styleText('green','已提交审核'),await submit(db,dir))}
  finally{await db.close()}
}
