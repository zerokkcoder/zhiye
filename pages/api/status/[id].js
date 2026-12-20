import {api} from '../../../server/http.js'
import {status} from '../../../server/actions.js'

export const config={api:{bodyParser:false}}
export default api('status',status,{role:'login',method:'GET'})
