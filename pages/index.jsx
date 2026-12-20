export {Catalog as default} from '../components/Courses'
import {catalog} from '../server/pages'

export async function getServerSideProps(ctx){
  if(ctx.req.coursePage?.page!=='home')return {notFound:true}
  return {props:{site:{...ctx.req.coursePage,...await catalog(ctx)}}}
}
