import {api} from '../../../server/http.js'

export const config={api:{bodyParser:false}}
export default api('notify',null,{notification:true})
