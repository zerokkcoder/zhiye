export {Terms as default} from '../components/Courses'
import {page} from '../server/http.js'

export const getServerSideProps=page('terms')
