import {api} from '../../../server/http.js'
import {refresh} from '../../../server/actions.js'

export const config={api:{bodyParser:false}}
export default api('refresh',refresh,{role:'login',limit:45,byEmail:true})
