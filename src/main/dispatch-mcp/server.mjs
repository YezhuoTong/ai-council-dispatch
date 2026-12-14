import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'

// Each bearer lives for one runtime attempt, including setup and teardown.
export class DispatchEndpoint {
  constructor(handle) {
    this.bindings = new Map()
    this.server = createServer(async (req,res) => {
      const send = (code,body) => {
        res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
        res.end(JSON.stringify(body))
      }
      if (req.method !== 'POST' || req.url !== '/call' || req.headers.origin ||
          req.headers.host !== new URL(this.url).host || req.headers['content-type'] !== 'application/json') {
        send(403,{error:'请求来源无效'}); return
      }
      const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization??'')
      const binding = match && this.bindings.get(match[1])
      if (!binding) {send(401,{error:'会话授权已失效'}); return}
      try {
        const parts = []
        let length = 0
        for await (const part of req) {
          length += part.length
          if (length>96*1024) {send(413,{error:'工具参数过长'}); return}
          parts.push(part)
        }
        if (this.bindings.get(match[1]) !== binding) throw Error('此轮已结束')
        const call = JSON.parse(Buffer.concat(parts).toString('utf8'))
        send(200,{value:handle(binding,call.name,call.arguments)})
      } catch(error) {send(400,{error:String(error.message).slice(0,2000)})}
    })
    this.server.requestTimeout = 15000
    this.server.headersTimeout = 10000
  }
  async listen() {
    await new Promise((ok,fail) => {
      this.server.once('error',fail)
      this.server.listen(0,'127.0.0.1',() => {this.server.off('error',fail); ok()})
    })
    this.url = 'http://127.0.0.1:'+this.server.address().port+'/call'
  }
  issue(owner) {
    const token = randomBytes(32).toString('base64url')
    this.bindings.set(token,owner)
    return token
  }
  revoke(token) {this.bindings.delete(token)}
  async close() {
    this.bindings.clear()
    const closed = new Promise(resolve=>this.server.close(resolve))
    this.server.closeAllConnections()
    await closed
  }
}
