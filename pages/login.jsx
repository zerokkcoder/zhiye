export {Login as default} from '../components/Courses'
import {page} from '../server/http.js'
import {login} from '../server/auth.js'

export const getServerSideProps=page('login',login,null,10)
