export {Detail as default} from '../../../components/Courses'
import {page} from '../../../server/http.js'
import {detail} from '../../../server/pages.js'

export const getServerSideProps=page('detail',detail)
