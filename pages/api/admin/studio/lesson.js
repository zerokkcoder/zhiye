import {readFileSync} from 'node:fs'
import {api} from '../../../../server/http.js'
import {lessonResponse} from '../../../../server/actions.js'
import {prepareLesson} from '../../../../server/lesson.js'

function sample({res}){
  const read=file=>readFileSync('studio/template/'+file,'utf8')
  const html=prepareLesson(read('reference/lesson.html'),asset=>read('assets/'+asset))
  return lessonResponse(res,html)
}

export default api('sample',sample,{method:'GET',role:'staff'})
