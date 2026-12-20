export {Catalog as default} from '../components/Courses'
import {page} from '../server/http.js'
import {catalog} from '../server/pages.js'

export const getServerSideProps=page('home',catalog)
