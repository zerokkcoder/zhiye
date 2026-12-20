// Resolve only after the buyer's order has been credited. Old versions retain
// their original entitlement even if no edition is currently on sale.
export async function destination(db,id,email){
  const row=await db.get(`SELECT COALESCE(currentCourse.id,c.id) AS target
    FROM orders o JOIN courses c ON c.id=o.course
    LEFT JOIN courses currentCourse ON currentCourse.live_slug=c.slug
    WHERE o.id=? AND o.email=? AND o.state='paid' AND (currentCourse.id IS NOT NULL OR c.status='offline')`,id,email)
  return row?'/course/'+row.target+'/2':'/mine'
}
