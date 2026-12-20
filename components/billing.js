import {parse} from 'csv-parse/browser/esm/sync'

export function readBill(bytes,day){
  let text
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
  const records=parse(text,{relax_column_count:true,skip_empty_lines:true,trim:true,bom:true})
  const rows=[]
  let columns
  for(const record of records){
    const fields=record.map(v=>v.trim())
    if(!columns){
      const names=fields.map(v=>v.replace(/^#\s*/,'').replace(/[（(]元[）)]$/,''))
      if(!names.includes('商户订单号'))continue
      columns=['商户订单号','支付宝交易号','订单金额','完成时间','业务类型'].map(k=>names.indexOf(k))
      if(columns.includes(-1))throw Error('请使用交易明细，不支持汇总表')
      continue
    }
    if(/^#\s*交易明细列表结束/.test(fields[0]))break
    if(fields[0].startsWith('#')||fields.every(v=>!v))continue
    const [id,trade,value,time,type]=columns.map(i=>fields[i])
    if(!/^[a-zA-Z0-9][\w.-]{0,63}$/.test(id||'')||!/^[a-zA-Z0-9][\w.-]{0,79}$/.test(trade||'')||
      !/^-?\d{1,10}(\.\d{1,2})?$/.test(value||'')||!['交易','退款'].includes(type))
      throw Error('交易行格式不正确，请核对订单号、交易号、金额和业务类型')
    if(!/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)||time.slice(0,10)!==day)
      throw Error('完成时间与所选日期不符，请使用单日账单')
    const amount=Math.round(Number(value)*100)
    if(type==='交易'&&amount<=0)throw Error('交易金额必须为正数')
    rows.push({id,trade,amount,refund:type==='退款'})
  }
  if(!columns)throw Error('未找到支付宝交易明细，请检查文件和表头')
  return rows
}

export function compare(sales,bill){
  const local=new Map(sales.map(o=>[o.id,o]))
  const ids=new Map(),trades=new Map()
  for(const b of bill)if(!b.refund){
    ids.set(b.id,(ids.get(b.id)||0)+1)
    trades.set(b.trade,(trades.get(b.trade)||0)+1)
  }
  const rows=bill.map(b=>{
    const o=local.get(b.id),issues=[]
    if(b.refund)issues.push('退款待复核')
    else{
      if(ids.get(b.id)>1||trades.get(b.trade)>1)issues.push('重复交易')
      if(!o)issues.push('本站缺单')
      else{
        if(o.amount!==b.amount)issues.push('金额不符')
        if(o.provider_id!==b.trade)issues.push('交易号不符')
      }
    }
    return {id:b.id,trade:b.trade,localTrade:o?.provider_id,local:o?.amount,bill:b.amount,issue:issues.join('、')}
  })
  for(const o of sales)if(!ids.has(o.id)){
    rows.push({id:o.id,localTrade:o.provider_id,local:o.amount,issue:'账单缺单'})
  }
  return rows
}

export function csv(rows){
  return '\uFEFF'+rows.map(row=>row.map(value=>{
    let text=String(value??'')
    if(/^[=+@\-\t\r\n]/.test(text))text="'"+text
    if(/^\d{12,}$/.test(text))text+='\t'
    return '"'+text.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
