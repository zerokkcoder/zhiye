import {copyFileSync,constants,lstatSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {validateSlug} from '../server/import.js'

const root=fileURLToPath(new URL('../private/',import.meta.url))
const template=fileURLToPath(new URL('./template/',import.meta.url))

export function createCourse(slug){
  validateSlug(slug)
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9]|admin)$/.test(slug))throw Error('请避开系统和站点保留名')
  mkdirSync(root,{recursive:true,mode:0o700})
  if(!lstatSync(root).isDirectory())throw Error('private 必须是普通目录，不能使用链接')
  const dir=join(root,slug)
  try{mkdirSync(dir,{mode:0o700})}
  catch(error){
    if(error.code==='EEXIST')throw Error('private/'+slug+' 已存在，未覆盖。续课请直接打开原目录。')
    throw error
  }
  for(const name of ['assets','lessons','reference','learning-records'])mkdirSync(join(dir,name))
  for(const file of ['assets/base.css','assets/check.js','reference/lesson.html'])
    copyFileSync(join(template,file),join(dir,file),constants.COPYFILE_EXCL)
  const manifest=JSON.parse(readFileSync(join(template,'course.json'),'utf8'))
  writeFileSync(join(dir,'course.json'),JSON.stringify({...manifest,slug},null,2)+'\n',{flag:'wx'})
  return dir
}

if(import.meta.main){
  try{
    const [slug,...rest]=process.argv.slice(2)
    if(!slug||rest.length)throw Error('用法 npm run course:new -- my-course')
    createCourse(slug)
    console.log('已创建 private/'+slug+'，请在此目录运行 /teach。参考 reference/lesson.html，按实际内容填写 course.json。')
    console.log('完成后回到项目根目录运行 npm run course:check -- ./private/'+slug)
  }catch(error){
    console.error('创建失败 · '+error.message)
    process.exitCode=1
  }
}
