import {parse,serialize} from 'parse5'
import {parse as parseScript} from 'acorn'

export const lessonLimit=2_000_000
const raster=/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/]+={0,2}$/i
const forbidden=new Set('base iframe frame frameset object embed portal fencedframe form audio video source track noscript foreignobject animate animatemotion animatetransform set use'.split(' '))
const restricted=new Set('fetch XMLHttpRequest WebSocket WebTransport EventSource sendBeacon RTCPeerConnection webkitRTCPeerConnection Worker SharedWorker serviceWorker importScripts location open top parent opener cookie eval Function'.split(' '))

function checkScript(source){
  // Catch accidental dependencies in trusted author code. The browser enforces isolation.
  parseScript(source,{ecmaVersion:'latest',onToken({type,value}){
    if(type.label==='import'||(['name','string'].includes(type.label)&&restricted.has(value)))
      throw Error('脚本包含网络、导航或跨窗口操作')
  }})
}

function checkStyle(css){
  if(/@import|@namespace|(?:url|image-set|image|src)\s*\(|\\|\/\*/i.test(css.replace(/\/\*[\s\S]*?\*\//g,'')))
    throw Error('样式中不允许引用外部资源')
}

export function prepareLesson(source,readAsset){
  if(!source.trim()||source.includes('\0')||Buffer.byteLength(source)>lessonLimit)throw Error('课件为空、含无效字符或超过 2 MB')
  const doc=parse(source)
  let size=Buffer.byteLength(source)
  function walk(node,depth){
    if(depth>100)throw Error('课件嵌套过深')
    const tag=node.tagName?.toLowerCase()
    if(forbidden.has(tag))throw Error('不支持的课件标签 '+tag)
    const attrs=Object.fromEntries((node.attrs||[]).map(a=>[a.name.toLowerCase(),a.value]))
    if(tag==='link'||(tag==='script'&&attrs.src!==undefined)){
      const style=tag==='link'
      const file=/^\.\.\/assets\/([a-zA-Z0-9_-][\w.-]{0,119}\.(css|js))$/.exec(style?attrs.href:attrs.src)
      if(!readAsset||!file||file[2]!== (style?'css':'js')||(style&&attrs.rel!=='stylesheet')||
        node.attrs.length!==(style?2:1))throw Error('仅支持 ../assets/ 下的本地 CSS 和 JS')
      const content=readAsset(file[1])
      size+=Buffer.byteLength(content)
      if(size>lessonLimit||/<\/(?:style|script)/i.test(content))throw Error('内嵌资源过大或含结束标签')
      node.nodeName=node.tagName=style?'style':'script'
      node.attrs=[]
      node.childNodes=[{nodeName:'#text',value:content,parentNode:node}]
    }
    if(tag==='meta'&&attrs['http-equiv']!==undefined)throw Error('课件不允许 HTTP 指令')
    if(tag==='a'&&attrs.href!==undefined){
      if(!/^https?:\/\/[^\s]+$/i.test(attrs.href))throw Error('参考链接仅允许 HTTP 或 HTTPS')
      node.nodeName=node.tagName='span'
      node.attrs=[]
      node.childNodes.push({nodeName:'#text',value:' '+attrs.href,parentNode:node})
    }
    for(const {name,value,prefix} of node.attrs||[]){
      if(tag==='img'&&name==='src'&&raster.test(value))continue
      if(prefix||/^(?:on.*|src|srcset|href|imagesrcset|action|formaction|poster|background|ping|srcdoc|data|manifest|nonce|target|attributionsrc)$/i.test(name))
        throw Error('不允许的课件属性 '+name)
      if(name==='style'||node.namespaceURI!=='http://www.w3.org/1999/xhtml')checkStyle(value)
    }
    if(node.tagName==='style'||node.tagName==='script'){
      const text=node.childNodes.map(child=>child.value).join('')
      if(node.tagName==='style')checkStyle(text)
      else checkScript(text)
    }
    for(const child of node.childNodes||[])walk(child,depth+1)
    if(node.content)walk(node.content,depth+1)
  }
  walk(doc,0)
  const html=serialize(doc)
  if(Buffer.byteLength(html)>lessonLimit)throw Error('内嵌后课件超过 2 MB')
  return html
}
