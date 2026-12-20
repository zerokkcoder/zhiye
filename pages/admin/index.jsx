export {Admin as default} from '../../components/Admin'
import {page} from '../../server/http.js'
import {dashboard} from '../../server/pages.js'

export const getServerSideProps=page('admin',dashboard,'staff')
