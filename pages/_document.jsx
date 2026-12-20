import Document, {Html, Head, Main, NextScript} from 'next/document'

export default class SiteDocument extends Document {
  static async getInitialProps(ctx){
    const props=await Document.getInitialProps(ctx)
    return {...props,nonce:ctx.req?.pageNonce}
  }
  render(){
    const {nonce}=this.props
    return <Html lang="zh-CN"><Head nonce={nonce}/><body><Main/><NextScript nonce={nonce}/></body></Html>
  }
}
