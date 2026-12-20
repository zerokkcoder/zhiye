import {api} from '../../../server/http.js'
import {buy} from '../../../server/checkout.js'

export const config={api:{bodyParser:false}}
export default api('buy',buy,{role:'login',limit:20})
