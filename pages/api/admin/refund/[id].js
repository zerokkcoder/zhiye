import {api} from '../../../../server/http.js'
import {reviewRefund} from '../../../../server/refunds.js'

export const config={api:{bodyParser:false}}
export default api('reviewRefund',reviewRefund,{role:'staff',limit:60})
