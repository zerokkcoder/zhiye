# 知页 · 互动课程网站

[开发计划、验收条件与完成记录](TODO.md)

本机使用 Node.js 24.12+、MySQL 5.7.26 和 Chrome。线上建议用受支持的 MySQL 8.4 LTS 及独立最小权限账户。不要把本地 root 配置带到服务器。当前只在本机运行。

## 全栈单体架构

一个站点只运行一个 Node 进程。Express 5 挂载 Nuxt 4 的 Nitro 请求处理器，同一域名提供服务端渲染页面、Vue 3 交互、课件和支付回调。所有表单同源提交，无需独立前端站点或跨域配置。

| 位置 | 用途 |
| --- | --- |
| `server/index.js`、`server/auth.js`、`server/pages.js`、`server/checkout.js` | 入口、安全响应头、会话、登录、限流、页面数据与下单 |
| `server/routes/` | Nitro 处理审核、课件读取、订单状态、补查和支付宝通知 |
| `app/` | Vue 页面组件、站点样式和交互逻辑。只接收服务端明确选择的页面数据 |
| `server/db.js`、`server/payment.js`、`server/import.js` | MySQL 事务、支付验签与课程导入 |

首次运行请先配置下文的本地 MySQL 和 .env，然后执行以下命令。

```sh
npm ci
npm run dev
```

`npm run dev` 构建并启动 3210 演示站。修改 Vue 组件、Nitro 路由或 Nuxt 配置后重新构建并重启。已构建时可直接使用 `npm run demo`、`npm run sandbox` 或 `npm start` 启动对应环境。测试前先运行 `npm run build`。请从项目根目录使用这些入口，直接运行 Nuxt 开发服务器不会加载本项目的会话与安全中间件。

## 本机验收

打开 http://127.0.0.1:3210 。如果服务已退出，进入项目根目录运行 `npm run demo`。本机服务仅监听回环地址，禁止通过代理开放演示站。演示登录固定为两个体验身份，所有购买均模拟，数据保存在 zhiye_demo。

1. 先在访客状态试学，打开 http://127.0.0.1:3210/content/3/2 应看到 Forbidden。首节课可以答题。
2. 登录 → 管理员体验 → 管理后台。打开 #4 预览付费课。点击审核上架后，#3 下架。也可填写意见退回，改好再提交。
3. 退出 → 登录 → 学员体验。选一门课买断，模拟付款后在「我的学习」检查订单。另一门课的第二课应仍锁定。
4. 在首页开通月卡，确认全部在架课程可学。再次购买增加 30 天。单课买断不受月卡到期或下架影响。
5. 执行 `npm test` 和 `npm run browser`。测试使用 zhiye_test 内的随机前缀表并清理本轮测试表。浏览器测试需要本地 Chrome 和空闲端口 3257。

新机器先执行 `npm ci`，复制 .env.example 为 .env，填写 MySQL 账号并预建不同的 utf8mb4 数据库。测试库一栏留空时使用演示库内的独立临时命名表。程序自动按 `server/schema.sql` 初始化表。数据库使用 InnoDB，课程和课时在一个事务中导入。旧版 data/demo.sqlite 仅作本机留存，网站已不再使用它。

## 订单复用与继续支付

购买后浏览器会跳转到专属结算地址。刷新此页不提交订单。「我的学习」中本人待付订单在付款码可用期间可点「继续支付」。若已扫码但状态未确认，先点「重新查单」，勿重复付款。

- 同一个邮箱、同一课程 slug 共用一个待付订单，换版后沿用原订单金额。买断后不能重复购买。月卡独立处理，付款后应从最新首页发起续费，过期表单不会再次下单。
- MySQL 的 `checkouts` 表按邮箱和商品锁定订单号。应用先提交订单，再调用支付宝，不在网络请求期间持有行锁。生成付款码的请求独占 60 秒，进程中断后重试仍使用原商户订单号。网站保存付款码并允许恢复 15 分钟，超过时限后不以本地时间判定交易关闭。支付宝明确关闭后才能换新订单号。
- 升级时先停止旧版本写入并备份数据库，再构建并启动新版本。启动会按 `server/schema.sql` 新建 `checkouts` 表，原订单表无需改列。首次购买时会尝试沿用最近两小时内同一商品最新的历史待付订单，早期重复订单需人工核对。沙箱表有 `sandbox_` 前缀。
- 回退时暂停下单并核对未完成交易，恢复旧版代码与构建产物，保留新增表及订单记录。旧版不具备订单复用能力。付款码属于敏感交易数据，不应输出到日志或提交数据库备份。

## 用 /teach 制作新课程

打开 [制课工作坊](studio/lessons/0001-first-course.html) 生成提示词，参照 [AI Hero 说明](https://www.aihero.dev/skills-teach)。本机已安装 teach。新机器可使用 `npx skills@latest add mattpocock/skills --skill=teach` 安装。

1. 在 private/ 下按主题建立独立文件夹，使用编程助手打开该课目录。输入 /teach 和目标学员、任务、反馈方式。Codex 中可从技能菜单选 $teach，或直接指明本机技能文件。先试做第一节，记录真实的卡点，下一次从该目录继续。
2. 按 [示例](examples/layout/course.json) 制作 course.json。这是本站要求的额外文件。slug 唯一标识课程，不同课不能复用。修订同一课程时保持 slug 不变。priceFen 为人民币分。art 1、2、3 分别对应布局、摄影、对话封面。
3. 至少两课，按照清单顺序，第一节免费。只导入 lessons/0001-name.html 这类文件。共享组件请严格按示例使用 `<link rel="stylesheet" href="../assets/base.css">` 和 `<script src="../assets/check.js"></script>`。导入器将其内嵌。课件在受限 iframe 中运行，只允许内联脚本、样式和 data 图片。将速查表内容整理到课内，跨课导航交给网站，外部参考链接供学员复制。不要放密钥、聊天记录、个人数据或未获商用授权的素材。
4. 回到网站根目录，执行 `npm run import -- --demo ./examples/photo`，更换末尾路径即可提交自己的课。在管理后台按编号预览后审核。每次导入新增待审版本。审核前旧课保持原状，审核通过时切换在架版本。买断订单按 slug 继承。
5. 只允许可信的本地作者操作导入命令。管理员审核需检查脚本、事实来源、版权、移动端效果、错误答案提示和定价。已授权的学员能查看 HTML 源码，不能依赖前端隐藏答案或防复制。

## 支付宝沙箱

运行 `npm run sandbox` 后访问 http://127.0.0.1:3211/login 。3210 仍为纯模拟演示。3211 仅在回环地址运行，采用独立 Cookie 和测试库中的 sandbox_ 前缀表，不要将本机体验登录暴露到公网。

1. 打开[支付宝开放平台沙箱](https://open.alipay.com/develop/sandbox/app)，选用支持当面付的独立沙箱应用。若已有项目共用该应用，先确认密钥归属，不要覆盖正在使用的密钥。
2. 在自定义密钥模式配置 RSA2。将 private/sandbox/app-public.txt 中的应用公钥粘贴到平台。对应的 PKCS8 应用私钥 app-private.pem 只保存在本机。两者已在本机生成，未入库。
3. 将沙箱应用 APPID 填入 private/sandbox/config.env 的 APP_ID，将平台返回的支付宝公钥（单行 Base64）填入 ALIPAY_PUBLIC_KEY。不要混用应用公钥与支付宝公钥。刷新网页即可读取配置，勿开启正式 PAYMENT。
4. 选学员体验，先检查第二课锁定，点击买断。使用支付宝沙箱客户端和沙箱买家扫码，以虚拟余额支付。页面每 5 秒主动向沙箱查单，15 分钟后停止。关闭页面后可在「我的学习」点「重新查单」。无需公网回调或商户 PID。
5. 核对订单变为已付款，第二课解锁。另购月卡应能访问其他在架课程。沙箱默认主动查单，可按下面的步骤单独验证异步通知。

### 验证沙箱异步通知

1. 将受信 HTTPS 隧道转发到本机 3211，只允许 POST /alipay/notify，保留原始 Host 和转发头。服务端拒绝通过代理访问体验登录。先验证外网访问 /login 返回 403，且无签名的回调返回 400、failure 和 X-Zy-Notify: sandbox。
2. 启动前在当前 PowerShell 会话设置 `$env:SANDBOX_NOTIFY_URL='https://你的隧道域名/alipay/notify'`，然后执行 `npm run sandbox`。临时地址变化时重启服务并重新生成订单。测试结束后关闭临时隧道，清除该变量并重启沙箱服务，避免域名被重新分配。
3. 只用新订单测试。保存二维码后关闭结算页，再使用沙箱买家扫码，不要点「重新查单」。以服务端 MySQL 的 sandbox_receipts 为准，trade_status 为 TRADE_SUCCESS 或 TRADE_FINISHED 且 first_credit=1 表示回调首次入账。first_credit=0 表示接收到了已验证的回调，但本次通知没有首次开通权益。deliveries 记录同一订单同一状态的通知次数。
4. 以上仅验证沙箱。正式站使用 ORIGIN 下的 /alipay/notify，并额外匹配正式商户 PID。不要将沙箱配置用于正式收款。

沙箱与正式环境只使用[支付宝当面付扫码支付](https://opendocs.alipay.com/open/f540afd8_alipay.trade.precreate)，统一调用 alipay.trade.precreate，明确指定 product_code 为 FACE_TO_FACE_PAYMENT。这是普通当面付的默认值。当面付快捷版要求 OFFLINE_PAYMENT，当前未按快捷版配置。手机沙箱客户端无法付款时，请先从「我的学习」重新查单。WAIT_BUYER_PAY 表示支付宝已记录交易但尚未付款，TRADE_CLOSED 表示交易已关闭。不要重复付款。

## 后续 Linux 部署清单

当前未部署。生产站与演示站分离，线上不要运行 `server/local.js`。

- 使用独立非 root 系统用户、Node.js 24.12+、MySQL 和 HTTPS，在新发布目录执行 `npm ci` 和 `npm run build`。保留项目入口、运行依赖和 .output 目录，构建成功后再切换版本。使用独立的生产库，按 `server/schema.sql` 建表，定期备份并演练恢复。环境文件仅允许应用账户读取。生产环境需填写 .env.example 中的站点、邮件和数据库参数。管理员邮箱必须能接收验证码。SMTP_URL 形如 smtps://用户名:经过URL编码的密码@邮件主机:465。
- `npm start` 启动正式应用，反向代理转发到 127.0.0.1:3000。保留 Host，设置 X-Forwarded-Proto，覆盖 X-Forwarded-For 为真实客户端 IP。PROXY=1 对应单层受信代理。ORIGIN 填完整 HTTPS 源，末尾不带斜杠。禁止公开项目根目录、.env、private、data 和课程文件。用进程管理器保持服务运行。
- 正式课程用 `npm run import -- ./private/课程目录` 提交，勿带 --demo。定价和审核均需人工确认。上线前完善运营主体、备案信息、隐私政策、售后与退款规则和客服联系方式，并核实所需许可。
- 支付默认关闭。按 [支付宝官方 SDK](https://github.com/alipay/alipay-sdk-nodejs-all) 的普通公钥模式设置当面付应用、卖家 ID、应用 PKCS8 私钥和支付宝公钥文件。文件置于站点外。PAYMENT=alipay 后重启。服务端调用 alipay.trade.precreate，异步地址为 ORIGIN 加 /alipay/notify，需要公网 HTTPS 接收表单 POST。使用支付宝扫码，订单在验签、应用与卖家 ID、金额及状态校验成功后开通。每次续费手动付款，无自动扣款协议。
- 正式结算页优先等异步通知，每 3 秒查询本地订单。15 秒后仍未确认时，服务端调用支付宝查单，后续间隔至少 30 秒。页面轮询约 15 分钟后停止。关闭页面后，登录「我的学习」可对本人未确认的订单点击「重新查单」。若仍未确认，请凭订单号联系售后，避免重复付款。
- 正式站补查已用本机模拟网关验证，正式商户尚未实测。上线前验证真实邮箱、支付宝小额付款、重复通知、退款和对账。当前尚无离线定时补单、自动退款、部分退款处理或自动对账。
