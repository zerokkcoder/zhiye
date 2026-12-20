import {api} from '../../../server/http.js'
import {searchOrders} from '../../../server/orderSearch.js'

export const config={api:{bodyParser:false}}
export default api('orderSearch',async({db,body,res})=>{
  res.json(await searchOrders(db,body))
},{role:'staff',limit:120,byEmail:true})
