export {Catalog as default} from '../components/Courses'
import {page} from '../server/http.js'
import {library} from '../server/pages.js'

export const getServerSideProps=page('mine',library,'login')
