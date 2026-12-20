export {Verify as default} from '../../components/Courses'
import {page} from '../../server/http.js'
import {verifyAdmin} from '../../server/security.js'

export const getServerSideProps=page('verifyAdmin',verifyAdmin,null,12)
