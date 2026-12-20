export {Security as default} from '../../components/Admin'
import {page} from '../../server/http.js'
import {security} from '../../server/security.js'

export const getServerSideProps=page('security',security,'staff')
