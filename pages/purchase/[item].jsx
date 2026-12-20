export {Purchase as default} from '../../components/Orders'
import {page} from '../../server/http.js'
import {purchase} from '../../server/checkout.js'

export const getServerSideProps=page('purchase',purchase,'login')
