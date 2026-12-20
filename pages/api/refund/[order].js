import {api} from '../../../server/http.js'
import {refund} from '../../../server/refunds.js'

export const config={api:{bodyParser:false}}
export default api('refund',refund,{role:'login',limit:30})
