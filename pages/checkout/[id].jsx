export {Checkout as default} from '../../components/Orders'
import {page} from '../../server/http.js'
import {checkout} from '../../server/checkout.js'

export const getServerSideProps=page('checkout',checkout,'login')
