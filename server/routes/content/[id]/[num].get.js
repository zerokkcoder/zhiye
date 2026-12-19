export default defineEventHandler(async event=>{
  const {db,viewer,prepareLesson}=event.node.req.services
  const {id,num}=getRouterParams(event)
  if(!/^[1-9]\d*$/.test(id)||!/^[1-9]\d*$/.test(num))throw createError({statusCode:404})
  const course=await db.get('SELECT slug,status FROM courses WHERE id=?',id)
  if(!viewer.visible(course))throw createError({statusCode:404})
  if(num!=='1'&&!viewer.access(course))throw createError({statusCode:403})
  const lesson=await db.get('SELECT html FROM lessons WHERE course=? AND num=?',id,num)
  if(!lesson)throw createError({statusCode:404})
  setHeader(event,'Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
  setHeader(event,'Referrer-Policy','no-referrer')
  setHeader(event,'Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  setHeader(event,'X-DNS-Prefetch-Control','off')
  setHeader(event,'Content-Type','text/html; charset=utf-8')
  // Stored lessons may predate the current import policy.
  try{return prepareLesson(lesson.html)}
  catch{throw createError({statusCode:422,statusMessage:'Lesson requires review'})}
})
