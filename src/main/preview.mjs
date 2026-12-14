import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const types = {'.html':'text/html','.htm':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif',
  '.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2'};
export function localURL(raw) {
  const u=new URL(raw);
  if(!['http:','https:'].includes(u.protocol) || u.username || u.password ||
    !['127.0.0.1','localhost','[::1]'].includes(u.hostname)) throw Error('请输入本机 localhost 或 127.0.0.1 页面地址');
  return u.href;
}
export class PreviewServer {
  #tickets=new Map();
  #artifacts;
  constructor(artifacts) {this.#artifacts=artifacts;}
  async #read(file) {
    if(!this.#artifacts) return readFile(file.frozenPath);
    // Frozen blobs are named by freeze() using the digest and a short extension,
    // so old absolute paths recorded inside a redirected profile are unnecessary.
    if(!/^[a-f0-9]{64}$/.test(file.sha256)) throw Error('冻结产物缺少有效的 SHA-256');
    const extension=path.extname(file.path).match(/^\.[a-z0-9]{1,12}$/i)?.[0]??'';
    const bytes=await readFile(path.join(this.#artifacts,file.sha256+extension));
    if(createHash('sha256').update(bytes).digest('hex')!==file.sha256) throw Error('冻结产物的 SHA-256 与原始记录不一致');
    return bytes;
  }
  async start() {
    this.server=http.createServer(async(req,res)=>{
      try {
        if(req.method!=='GET' || req.headers.host!=='127.0.0.1:'+this.port) throw Error();
        const [key,...parts]=new URL(req.url,'http://127.0.0.1').pathname.slice(1).split('/');
        const file=this.#tickets.get(key)?.get(parts.map(decodeURIComponent).join('/'));
        if(!file) throw Error();
        const bytes=await this.#read(file);
        res.writeHead(200,{'Content-Type':types[path.extname(file.path).toLowerCase()]||'text/plain; charset=utf-8',
          'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
          'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'"});
        res.end(bytes);
      } catch {res.writeHead(404);res.end();}
    });
    await new Promise((ok,fail)=>{this.server.once('error',fail);this.server.listen(0,'127.0.0.1',ok);});
    this.port=this.server.address().port;
  }
  async inspect(file,artifacts) {
    if(!file?.frozenPath) throw Error('没有可预览的已登记文件');
    const name=path.basename(file.path), ext=path.extname(name).toLowerCase();
    if(ext==='.html' || ext==='.htm') {
      const key=randomBytes(24).toString('hex');
      const refs=new Map();
      for(const row of artifacts.filter(x=>x.conversationId===file.conversationId && x.taskId===file.taskId))
        refs.set(row.path.replaceAll('\\','/'),row);
      refs.set(file.path.replaceAll('\\','/'),file);
      if(this.#tickets.size>=32) this.#tickets.delete(this.#tickets.keys().next().value);
      this.#tickets.set(key,refs);
      return {kind:'html',name,url:'http://127.0.0.1:'+this.port+'/'+key+'/'+file.path.split(/[\\/]/).map(encodeURIComponent).join('/')};
    }
    if(file.size>8*1024*1024) throw Error('文件超过 8 MiB，内联预览已折叠。原文件在项目内 '+file.path);
    const bytes=await this.#read(file);
    if(types[ext]?.startsWith('image/')) return {kind:'image',name,url:'data:'+types[ext]+';base64,'+bytes.toString('base64')};
    if(bytes.includes(0)) throw Error('此二进制文件无正文预览。原文件在项目内 '+file.path);
    return {kind:ext==='.md'?'markdown':['.diff','.patch'].includes(ext)?'diff':'text',name,content:bytes.toString('utf8')};
  }
  close(){this.server?.closeAllConnections();this.server?.close();}
}
