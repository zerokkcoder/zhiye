import {api} from '../../../server/http.js'
import {review} from '../../../server/versions.js'

export const config={api:{bodyParser:false}}
export default api('review',review,{role:'staff'})
