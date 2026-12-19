import { closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync } from 'node:fs'
import { join,relative,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {prepareLesson,lessonLimit} from './lesson.js'
import { database } from './db.js'
import { styleText } from 'node:util'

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
  return (name,limit)=>{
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
}

export async function submit(db, dir) {
  const read=packageReader(dir)
  const manifest=read('course.json',128_000)
  const c=JSON.parse(manifest)
  const valid=(v,max)=>typeof v==='string' && v.trim() && v.length<=max
  if(!valid(c.slug,60)||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug)
    ||!valid(c.title,50)||!valid(c.intro,240)||!valid(c.category,12)
    ||!Number.isSafeInteger(c.priceFen)||c.priceFen<1||c.priceFen>10000000
    ||![1,2,3].includes(c.art)||!Array.isArray(c.lessons)||c.lessons.length<2||c.lessons.length>200)
    throw Error('课程信息无效，请参考 examples 中的 course.json，每门 2 至 200 课')
  let size=Buffer.byteLength(manifest)
  const seen=new Set()
  const lessons=c.lessons.map(({file,title})=>{
    if(!valid(title,80)||!valid(file,128)||!/^\d{4}-[a-z0-9-]+\.html$/.test(file)||seen.has(file))
      throw Error('课时标题或文件名无效，文件名不可重复')
    seen.add(file)
    try{
      const html=prepareLesson(read('lessons/'+file,lessonLimit),asset=>read('assets/'+asset,1_000_000))
      size+=Buffer.byteLength(html)
      if(size>courseLimit)throw Error('内嵌后课程总大小超过 20 MB')
      return {title,html}
    }catch(error){throw Error(file+' 导入失败，'+error.message)}
  })
  return db.transaction(async tx=>{
    const id=(await tx.run('INSERT INTO courses(slug,title,category,intro,price,art) VALUES(?,?,?,?,?,?)',
      c.slug,c.title,c.category,c.intro,c.priceFen,c.art)).insertId
    for(const [i,{title,html}] of lessons.entries()){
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
