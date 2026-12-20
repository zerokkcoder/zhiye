import {api} from '../../server/http.js'
import {logout} from '../../server/auth.js'

export const config={api:{bodyParser:false}}
export default api('logout',logout)
