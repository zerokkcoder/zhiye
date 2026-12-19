export default defineNitroPlugin(nitro => {
  nitro.hooks.hook('render:html',(html,{event})=>{
    const nonce=event.node.req.pageNonce
    if(!nonce)return
    for(const part of ['head','bodyPrepend','bodyAppend']){
      html[part]=html[part].map(tag=>tag.replace(/<script\b/g,'<script nonce="'+nonce+'"'))
    }
  })
})
