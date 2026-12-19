const search=document.querySelector('[type=search]')
if(search){
  const filters=[...document.querySelectorAll('.filter')]
  const cards=[...document.querySelectorAll('.card')]
  function refresh(){
    const cat=filters.find(b=>b.ariaPressed==='true').textContent
    for(const card of cards)card.hidden=(cat!=='全部'&&card.dataset.cat!==cat)||
      !card.innerText.concat(card.textContent).toLowerCase().includes(search.value.trim().toLowerCase())
    document.querySelector('#empty').hidden=cards.some(c=>!c.hidden)
  }
  filters.forEach(b=>b.onclick=()=>{
    filters.forEach(x=>x.ariaPressed=String(x===b))
    refresh()
  })
  search.oninput=refresh
}
const qr=document.querySelector('[data-order]')
if(qr){
  const sandbox=qr.dataset.sandbox==='true'
  const status=document.querySelector('#gateway')
  const messages={waiting:'已查到交易，等待买家付款。',not_found:'暂未查到交易。如已付款，请勿重复支付。',error:'查单失败，正在重试。请勿重复支付。'}
  let nextQuery=Date.now()+15000
  const end=Date.now()+900000
  async function poll(){
    try{
      const query=sandbox||Date.now()>=nextQuery
      if(query)nextQuery=Date.now()+30000
      const r=query?await fetch('/refresh/'+qr.dataset.order,{method:'POST',headers:{Accept:'application/json'}}):
        await fetch('/status/'+qr.dataset.order)
      if(r.redirected)return location.replace('/mine')
      if(!r.ok)throw Error('查单失败')
      const order=await r.json()
      if(order.state!=='pending')return location.replace('/mine')
      if(status&&query)status.textContent=messages[order.gateway]||'正在确认交易状态…'
    }catch{if(status)status.textContent=messages.error}
    if(Date.now()<end)setTimeout(poll,sandbox?5000:3000)
    else location.replace('/mine')
  }
  setTimeout(poll,3000)
}
