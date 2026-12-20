import { closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync } from 'node:fs'
import { join,relative,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {prepareLesson,lessonLimit} from './lesson.js'

const root=fileURLToPath(new URL('../',import.meta.url))
const courseLimit=20_000_000

function packageReader(dir){
  const parts=relative(root,resolve(dir)).split(sep)
  if(!['private','examples'].includes(parts[0])||parts.length<2||dir.split(/[\\/]/).includes('..'))
    throw Error('课程目录必须在本站 private 或 examples 下，不能包含 ..')
  function checked(names){
    let path=root
    for(const name of names){
      if(!name||name==='..'||/[:\\/]/.test(name))throw Error('非法课件路径')
      path=join(path,name)
      if(lstatSync(path).isSymbolicLink())throw Error('课件路径不能包含符号链接或目录联接')
    }
    if(relative(realpathSync(root),realpathSync(path))!==names.join(sep))throw Error('课件路径不匹配')
    return path
  }
  const cache=new Map()
  let total=0
  function load(name,limit){
    if(cache.has(name))return cache.get(name)
    const path=checked([...parts,...name.split('/')])
    const check=stat=>{
      if(!stat.isFile()||stat.nlink!==1)throw Error('仅接受普通文件，不能包含硬链接')
      if(stat.size>limit||stat.size+total>courseLimit)throw Error('文件或课程总大小超限')
    }
    const before=lstatSync(path)
    check(before)
    const fd=openSync(path,'r')
    try{
      const opened=fstatSync(fd)
      check(opened)
      if(before.dev!==opened.dev||before.ino!==opened.ino)throw Error('课件路径已变化')
      const bytes=Buffer.alloc(opened.size)
      let offset=0
      while(offset<bytes.length){
        const count=readSync(fd,bytes,offset,bytes.length-offset,null)
        if(!count)throw Error('课件已变化，请重试')
        offset+=count
      }
      if(fstatSync(fd).size!==opened.size)throw Error('课件已变化，请重试')
      total+=bytes.length
      const value=new TextDecoder('utf8',{fatal:true}).decode(bytes)
      if(value.includes('\0'))throw Error('课件必须是 UTF-8 文本')
      cache.set(name,value)
      return value
    }finally{closeSync(fd)}
  }
  return (name,limit)=>{
    try{return load(name,limit)}
    catch(error){
      const reason={
        ENOENT:'文件不存在，请检查目录、文件名和大小写',
        ENOTDIR:'路径中包含非目录项',
        EACCES:'没有读取权限',
        EPERM:'没有读取权限',
        ERR_ENCODING_INVALID_ENCODED_DATA:'请另存为 UTF-8 文本'
      }[error.code]
      throw Error(name+' · '+(reason||error.message))
    }
  }
}

export function validateSlug(value){
  if(typeof value!=='string'||value.length>60||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value))
    throw Error('slug 请使用 1 至 60 位小写英文或数字，单词间用一个短横线连接')
}

function parseManifest(text){
  let c
  try{c=JSON.parse(text)}
  catch(error){
    const position=error.message.match(/line (\d+) column (\d+)/)
    throw Error('JSON 格式错误'+(position?'，第 '+position[1]+' 行第 '+position[2]+' 列':'')+'，请检查双引号、括号和逗号')
  }
  if(!c||typeof c!=='object'||Array.isArray(c))throw Error('顶层必须是一个 JSON 对象')
  validateSlug(c.slug)
  function field(value,key,max){
    if(typeof value!=='string'||!value.trim()||value.length>max)
      throw Error(key+' 需要 1 至 '+max+' 个字符')
  }
  field(c.title,'title 课程标题',50)
  field(c.category,'category 分类',12)
  field(c.intro,'intro 简介',240)
  if(!Number.isSafeInteger(c.priceFen)||c.priceFen<1||c.priceFen>10000000)
    throw Error('priceFen 应为 1 至 10000000 的整数，单位为分，例如 3900 表示 39 元')
  if(![1,2,3].includes(c.art))throw Error('art 封面编号应为数字 1、2 或 3')
  if(!Array.isArray(c.lessons)||c.lessons.length<2||c.lessons.length>200)
    throw Error('lessons 请按教学顺序列出 2 至 200 节课，首节免费')
  const seen=new Set()
  for(const [i,lesson] of c.lessons.entries()){
    const label='lessons['+i+'] 第 '+(i+1)+' 节'
    field(lesson?.title,label+' title 标题',80)
    const file=lesson.file
    field(file,label+' file 文件名',128)
    if(!/^\d{4}-[a-z0-9-]+\.html$/.test(file))throw Error(label+' 文件名应形如 0001-start.html，勿带目录')
    if(seen.has(file))throw Error(label+' 文件名重复，'+file)
    seen.add(file)
  }
  return c
}

// Preflight and submission compile the same snapshot, including all shared assets.
export function checkCourse(dir){
  const read=packageReader(dir)
  const manifest=read('course.json',128_000)
  let c
  try{c=parseManifest(manifest)}
  catch(error){throw Error('course.json · '+error.message)}
  let size=Buffer.byteLength(manifest)
  const lessons=c.lessons.map(({file,title},i)=>{
    try{
      const html=prepareLesson(read('lessons/'+file,lessonLimit),asset=>read('assets/'+asset,1_000_000))
      size+=Buffer.byteLength(html)
      if(size>courseLimit)throw Error('内嵌后课程总大小超过 20 MB')
      return {num:i+1,title,html}
    }catch(error){throw Error('第 '+(i+1)+' 节 '+file+' · '+error.message)}
  })
  return {slug:c.slug,title:c.title,category:c.category,intro:c.intro,price:c.priceFen,art:c.art,lessons}
}

async function save(db,{lessons,...course},revision){
  // Serializable protects even an empty slug range during concurrent first imports.
  try{
    return await db.prisma.$transaction(async tx=>{
      const latest=await tx.course.findFirst({where:{slug:course.slug},orderBy:{id:'desc'},select:{id:true,title:true}})
      if(latest?.id!==revision){
        if(!latest)throw Error('该 slug 尚无历史版本，请核对课程标识和版本编号')
        throw Error(course.slug+' 已用于《'+latest.title+'》 #'+latest.id+
          '。新课程请更换 slug。确认修订同一课程后使用 --revision '+latest.id+'，买断权益将继承。')
      }
      const {id}=await tx.course.create({data:{...course,lessons:{create:lessons}},select:{id:true}})
      return id
    },{isolationLevel:'Serializable'})
  }catch(error){
    if(error.code==='P2034')throw Error('存在并发提交，请核对最新版本后重试')
    throw error
  }
}

export async function submit(db,dir,revision){
  return save(db,checkCourse(dir),revision)
}

async function main(args){
  const check=args[0]==='--check'
  const revise=args[0]==='--revision'
  if(revise&&(args.length!==3||!(/^[1-9]\d*$/).test(args[1])||Number(args[1])>2147483647))
    throw Error('修订用法 npm run import -- --revision 最新编号 ./private/my-course')
  const dirs=args.slice(revise?2:check?1:0)
  const revision=revise?Number(args[1]):undefined
  if(!dirs.length)throw Error('请提供课程目录，例如 ./private/my-course')
  const courses=dirs.map(dir=>{
    let course
    try{course=checkCourse(dir)}catch(error){throw Error(dir+' · '+error.message)}
    const {title,slug,price,lessons}=course
    console.log(title+' ['+slug+'] · ¥'+(price/100).toFixed(2)+' · '+lessons.length+' 节')
    for(const lesson of lessons)
      console.log('  '+lesson.num+' '+(lesson.num===1?'免费试听':'付费')+' · '+lesson.title)
    return course
  })
  if(check)return console.log('检查通过，未连接数据库。请人工确认定价、版权和练习反馈。')
  const {database}=await import('./db.js')
  const db=await database()
  try{
    for(const course of courses)console.log('已提交审核 #'+await save(db,course,revision),course.slug,'→ /admin')
  }finally{await db.close()}
}

if(import.meta.main){
  main(process.argv.slice(2)).catch(error=>{
    console.error('操作失败 · '+error.message)
    process.exitCode=1
  })
}
