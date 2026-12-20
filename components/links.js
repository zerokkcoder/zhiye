// Only destinations that can be safely resumed with a GET are accepted.
export function returnPath(value){
  if(typeof value!=='string')return '/'
  if(value==='/mine'||value==='/purchase/month')return value
  if(/^\/checkout\/[a-z0-9_-]{1,32}$/i.test(value))return value
  const match=/^\/course\/([1-9]\d{0,9})(?:\/([1-9]\d{0,2}))?$/.exec(value)
  return match&&Number(match[1])<=2147483647&&Number(match[2]||1)<=200?value:'/'
}

export function loginUrl(path){
  const next=returnPath(path)
  return next==='/'?'/login':'/login?returnTo='+encodeURIComponent(next)
}

export function coursePath(site){
  return site.course?'/course/'+site.course.id+(site.num?'/'+site.num:''):'/'
}
