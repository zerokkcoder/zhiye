export async function register(){
  if(process.env.NEXT_RUNTIME==='nodejs'&&process.env.NEXT_PHASE!=='phase-production-build'){
    const {runtime}=await import('./server/runtime.js')
    await runtime()
  }
}
