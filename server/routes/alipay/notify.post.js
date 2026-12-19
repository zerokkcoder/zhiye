export default defineEventHandler(async event=>{
  const {handleNotify,sandbox,pay}=event.node.req.services
  setHeader(event,'Content-Type','text/plain; charset=utf-8')
  if(sandbox&&pay.notifyUrl)setHeader(event,'X-Zy-Notify','sandbox')
  try{
    if(await handleNotify(event.node.req.body))return 'success'
  }catch{console.error('支付宝通知校验失败')}
  setResponseStatus(event,400)
  return 'failure'
})
