import {api} from '../../server/http.js'
import {verify} from '../../server/auth.js'

export const config={api:{bodyParser:false}}
export default api('verify',verify,{limit:12})
