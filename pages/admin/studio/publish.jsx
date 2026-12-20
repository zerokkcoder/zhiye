import {page} from '../../../server/http.js'
import {StudioNav} from '../../../components/StudioNav'
import manifest from '../../../examples/layout/course.json'

export const getServerSideProps=page('publish',undefined,'staff')

export default function Publish(){
  return <div className="editor">
    <StudioNav/><h1>课程上架速查表</h1>
    <section>
      <h2>01　填写 course.json</h2>
      <p>在项目根目录用 npm run course:new -- grid-cards 建立独立目录，用 /teach 完成至少两节课。以下为布局课程的完整清单。</p>
      <pre>{JSON.stringify(manifest,null,2)}</pre>
      <ul>
        <li>slug 最多 60 个字符，只用小写英文、数字和短横线。同一课程换版时保留，其他课程不能复用。</li>
        <li>标题、分类和简介上限依次为 50、12 和 240 个字符。</li>
        <li>priceFen 使用人民币分，整数 1 到 10000000。3900 表示 39 元。art 取 1、2 或 3，对应布局、摄影、对话。</li>
        <li>按教学顺序列出 2 至 200 节课，首项免费。课时标题最多 80 个字符，file 只填文件名，不得重复。</li>
      </ul>
    </section>
    <section>
      <h2>02　检查与提交</h2>
      <p>将 grid-cards 替换为自己的课程标识。核对移动端、错误反馈、来源、商用授权及隐私，去掉网络依赖和本地跳转。</p>
      <pre>npm run course:check -- ./private/grid-cards</pre>
      <p>确认目标数据库和导入账号。首次提交使用以下命令。</p>
      <pre>npm run import -- ./private/grid-cards</pre>
      <p>修订同一课程时，先在版本管理中核对最新提交编号，包括退回及待审版本。用实际编号替换 12。</p>
      <pre>npm run import -- --revision 12 ./private/grid-cards</pre>
    </section>
    <section>
      <h2>03　审核与回退</h2>
      <p>在<a href="/admin">课程审核</a>按编号进入对比页，核对课程标识、价格、版本差异并预览全部课时。退回请说明原因。通过后退出管理员，验证首课试听、第二课锁定和已有买断学员的访问权限。</p>
      <p>需回退时选择已下架的历史版本，核对当前在架版本并填写原因，再点击「恢复此版本」。操作会保留订单和审核记录。</p>
    </section>
  </div>
}
