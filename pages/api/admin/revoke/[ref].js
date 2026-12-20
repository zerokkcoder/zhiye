import {api} from '../../../../server/http.js'
import {revoke} from '../../../../server/security.js'

export const config={api:{bodyParser:false}}
export default api('revoke',revoke,{role:'staff'})
