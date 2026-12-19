export default defineEventHandler(async event=>{
  const {db,viewer,refresh}=event.node.req.services
  const id=getRouterParam(event,'id')
  let gateway
  try{gateway=await refresh(id,viewer.email,getHeader(event,'accept')==='application/json'?'poll':'manual')}
  catch{gateway='error'}
  if(gateway==='missing')throw createError({statusCode:404})
  const order=await db.get('SELECT state FROM orders WHERE id=? AND email=?',id,viewer.email)
  if(!order)throw createError({statusCode:404})
  if(getHeader(event,'accept')==='application/json')return {...order,gateway}
  if(['pending','failed'].includes(order.state)&&gateway==='error'){
    setResponseStatus(event,502)
    return '支付宝查单失败，请稍后重试，勿重复付款。'
  }
  return sendRedirect(event,'/mine')
})
