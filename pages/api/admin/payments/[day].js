import {api} from '../../../../server/http.js'
import {payments} from '../../../../server/pages.js'

export const config={api:{bodyParser:false}}
export default api('payments',payments,{role:'staff',method:'GET'})
