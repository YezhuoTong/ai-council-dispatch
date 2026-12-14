'use strict'
const readline = require('node:readline')
const http = require('node:http')

const tools = require('./tools.cjs')
function invoke(parameters) {
  return new Promise((resolve,reject) => {
    const target = new URL(process.env.DISPATCH_ENDPOINT)
    if(target.protocol!=='http:' || target.hostname!=='127.0.0.1' || target.pathname!=='/call') throw Error('本地桥地址无效')
    const req=http.request(target,{method:'POST',headers:{Authorization:'Bearer '+process.env.DISPATCH_TOKEN,'Content-Type':'application/json'}},res=>{
      let data=''
      res.setEncoding('utf8')
      res.on('data',part=>{data+=part})
      res.on('error',reject)
      res.on('end',()=>{try {
        const doc=JSON.parse(data)
        if(res.statusCode!==200) throw Error(doc.error??'调用失败')
        resolve(doc.value)
      } catch(error) {reject(error)}})
    })
    req.setTimeout(15000,()=>req.destroy(Error('调度服务超时，请核对现有任务')))
    req.on('error',reject)
    req.end(JSON.stringify(parameters))
  })
}
const send = (id,body) => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...body})+'\n')
let initialized=false
async function dispatch(frame) {
  const {id,method,params={}} = frame
  if(id===undefined) return
  if(method==='initialize') {
    const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
    initialized=true
    send(id,{result:{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],
      capabilities:{tools:{}},serverInfo:{name:'dispatch',version:'1.0.0'}}})
  } else if(method==='ping') send(id,{result:{}})
  else if(!initialized) send(id,{error:{code:-32002,message:'Initialize first'}})
  else if(method==='tools/list') send(id,{result:{tools}})
  else if(method==='tools/call') {
    try {const value=await invoke({name:params.name,arguments:params.arguments});send(id,{result:{content:[{type:'text',text:JSON.stringify(value)}]}})}
    catch(error) {send(id,{result:{isError:true,content:[{type:'text',text:error.message}]}})}
  } else send(id,{error:{code:-32601,message:'Method not found'}})
}
readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
  try {const frame=JSON.parse(line); dispatch(frame).catch(()=>send(frame.id??null,{error:{code:-32603,message:'Bridge error'}}))}
  catch {send(null,{error:{code:-32700,message:'Parse error'}})}
})
