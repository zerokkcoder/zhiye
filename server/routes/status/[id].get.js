export default defineEventHandler(async event=>{
  const {db,viewer}=event.node.req.services
  return await db.get('SELECT state FROM orders WHERE id=? AND email=?',getRouterParam(event,'id'),viewer.email)||{}
})
