export function useSite() {
  return useState('site', () => useRequestEvent()?.node.req.coursePage)
}

export const money = fen => '¥' + Number((fen/100).toFixed(2))
export const date = seconds => new Date(seconds * 1000).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false
})
