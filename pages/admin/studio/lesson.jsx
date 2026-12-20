import {page} from '../../../server/http.js'
import {StudioNav} from '../../../components/StudioNav'

export const getServerSideProps=page('sample',undefined,'staff')

export default function Sample(){
  return <div className="editor">
    <StudioNav/><h1>互动练习样板</h1>
    <p>先选错一次，再试正确答案。新课程的 reference/lesson.html 使用同一份样板。改写后保存到 lessons 并更新清单。</p>
    <iframe title="金额换算练习" sandbox="allow-scripts" src="/api/admin/studio/lesson"/>
  </div>
}
