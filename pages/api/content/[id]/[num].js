import {api} from '../../../../server/http.js'
import {content} from '../../../../server/actions.js'

export const config={api:{bodyParser:false}}
export default api('content',content,{method:'GET'})
