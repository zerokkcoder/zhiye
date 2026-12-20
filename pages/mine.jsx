export {Catalog as default} from '../components/Courses'
import {library} from '../server/pages'

export async function getServerSideProps(ctx){
  if(ctx.req.coursePage?.page!=='mine')return {notFound:true}
  return {props:{site:{...ctx.req.coursePage,...await library(ctx)}}}
}
