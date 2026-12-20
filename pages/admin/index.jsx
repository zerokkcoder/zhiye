export {Admin as default} from '../../components/Admin'
import {dashboard} from '../../server/pages'

export async function getServerSideProps(ctx){
  if(ctx.req.coursePage?.page!=='admin')return {notFound:true}
  return {props:{site:{...ctx.req.coursePage,...await dashboard(ctx)}}}
}
