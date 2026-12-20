import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {parseEnv} from 'node:util'

const root=resolve(import.meta.dirname,'..')
const npm=process.env.npm_execpath
if(!npm)throw Error('请使用 npm run release:check')
const file=join(root,'.env')
const local=existsSync(file)?parseEnv(readFileSync(file,'utf8')):{}
const mysql={}
for(const key of ['MYSQL_HOST','MYSQL_PORT','MYSQL_USER','MYSQL_PASSWORD','MYSQL_DATABASE']){
  const value=process.env[key]??local[key]
  if(value!==undefined)mysql[key]=value
}
if(!mysql.MYSQL_DATABASE||!mysql.MYSQL_USER||!['localhost','127.0.0.1','::1'].includes(mysql.MYSQL_HOST??'127.0.0.1'))
  throw Error('请配置本机 MySQL 测试连接，禁止使用远程库')

// Never copy the workspace environment, dependencies, private courses or build outputs.
const files=execFileSync('git',['ls-files','-z','--','package.json','package-lock.json','next.config.mjs',
  'instrumentation.js','pages','components','server','prisma','public','studio','examples','test'],
  {cwd:root,encoding:'utf8'}).split('\0').filter(Boolean)
const env={NEXT_TELEMETRY_DISABLED:'1',CHECKPOINT_DISABLE:'1',PRISMA_HIDE_UPDATE_MESSAGE:'1'}
for(const key of ['PATH','HOME','USERPROFILE','SYSTEMROOT','WINDIR','APPDATA','LOCALAPPDATA','COMSPEC',
  'PATHEXT','TEMP','TMP','TMPDIR','ProgramFiles','ProgramFiles(x86)','LANG','SystemDrive']){
  if(process.env[key])env[key]=process.env[key]
}

const cwd=mkdtempSync(join(tmpdir(),'shiye-rel-'))
function run(args,testing=false){
  console.log('\n[REL-01] npm '+args.join(' '))
  execFileSync(process.execPath,[npm,...args],{cwd,env:testing?{...env,...mysql}:env,stdio:'inherit',windowsHide:true})
}
try{
  for(const path of files){
    const src=join(root,path),dest=join(cwd,path)
    if(!lstatSync(src).isFile()||path.split('/').some(x=>x.startsWith('.')))throw Error('意外的发布文件 '+path)
    mkdirSync(dirname(dest),{recursive:true})
    copyFileSync(src,dest)
  }
  run(['ci','--include=dev','--no-audit','--no-fund'])
  run(['audit','--include=dev','--audit-level=low'])
  run(['run','build'])
  run(['test'],true)
  run(['run','browser'],true)
  console.log('\nREL-01 全部通过')
}finally{
  rmSync(cwd,{recursive:true,force:true,maxRetries:5,retryDelay:500})
}
