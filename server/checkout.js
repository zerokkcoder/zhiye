import QRCode from 'qrcode'

export function registerCheckout(app,{db,demo,sandbox,pay,monthly,token,limit,login}){
  const {run,get}=db
  app.post('/buy/:item',login,limit(20),async (req,res)=>{
    if(req.body?.channel!==undefined)return res.status(400).send('支付方式已更新，请返回课程页面使用支付宝当面付。')
    if(!res.locals.enabled)return res.status(503).send('收款暂未开通')
    const c=req.params.item==='month'?null:await get("SELECT * FROM courses WHERE id=? AND status='live'",req.params.item)
    if(c===undefined||c&&req.services.viewer.owned.has(c.slug))return res.sendStatus(409)
    const amount=c?.price??monthly
    const id=token().slice(0,32)
    await run('INSERT INTO orders(id,email,course,amount,created) VALUES(?,?,?,?,UNIX_TIMESTAMP())',id,res.locals.email,c?.id??null,amount)
    const title=c?.title||'全站月卡 · 30 天'
    let qr=null
    if(pay){
      try{
        qr=await QRCode.toDataURL(await pay.create(id,amount,title))
      }
      catch(err){
        if(!sandbox)throw err
        return res.status(502).send('沙箱预下单失败。请核对自定义密钥、当面付权限与网关连接。')
      }
    }
    return req.view('checkout',{title,id,amount,qr})
  })
  if(demo&&!sandbox)app.post('/simulate/:id',login,async (req,res)=>{
    await run("UPDATE orders SET state='paid',paid=UNIX_TIMESTAMP() WHERE id=? AND email=? AND state='pending'",req.params.id,res.locals.email)
    res.redirect('/mine')
  })
}
