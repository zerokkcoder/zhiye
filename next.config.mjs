const actions=[
  "/verify",
  "/logout",
  "/admin/revoke/:ref",
  "/admin/payments/:day",
  "/admin/refund/:id",
  "/refund/:order",
  "/buy/:item",
  "/content/:id/:num",
  "/review/:id",
  "/status/:id",
  "/refresh/:id",
  "/alipay/notify"
]

export default {
  poweredByHeader:false,
  images:{unoptimized:true},
  reactStrictMode:true,
  experimental:{cpus:2},
  serverExternalPackages:['@prisma/client','@prisma/adapter-mariadb','mysql2','alipay-sdk','nodemailer','otpauth','qrcode'],
  async rewrites(){
    return [
      ...actions.map(source=>({source,destination:'/api'+source})),
      {source:'/static/:file',destination:'/:file'}
    ]
  },
  async headers(){
    return [{source:'/:path*',headers:[
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'X-Frame-Options',value:'SAMEORIGIN'},
      {key:'Referrer-Policy',value:'same-origin'},
      {key:'Strict-Transport-Security',value:'max-age=31536000'},
      {key:'Cross-Origin-Opener-Policy',value:'same-origin'},
      {key:'Cross-Origin-Resource-Policy',value:'same-origin'}
    ]}]
  }
}
