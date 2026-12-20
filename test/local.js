import {Socket} from 'node:net'

// Tests use local HTTP(S), SMTP and MySQL. Reject remote TCP before DNS,
// including a future accidental use of a real payment client.
const connect=Socket.prototype.connect
Socket.prototype.connect=function(...args){
  const [first,second]=Array.isArray(args[0])?args[0]:args
  const host=typeof first==='object'?first.host:typeof second==='string'?second:null
  if(host&&!['127.0.0.1','::1','localhost'].includes(host))
    throw Error('回归仅允许回环地址')
  return connect.apply(this,args)
}
process.env.NEXT_TELEMETRY_DISABLED='1'
process.env.PAYMENT='off'
process.env.PAYMENT_RECOVERY='off'
