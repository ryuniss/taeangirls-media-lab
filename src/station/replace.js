'use strict';
const fs = require('fs');
const path = require('path');
const {pipeline} = require('stream/promises');
const {randomUUID} = require('crypto');

// Only the same local station can replace its configured files. Never take a
// filename from the request. Keep backups outside the directory served by HTTP.
async function replace(req, res, root, entries) {
  const fail = (status, msg) => { res.writeHead(status, {'Content-Type':'text/plain; charset=utf-8'}); res.end(msg); };
  const host = req.headers.host;
  if (req.method !== 'PUT' || !['localhost','127.0.0.1'].some(name => host === name + ':' + req.socket.localPort)
      || req.headers.origin !== 'http://' + host || req.headers['x-local-media'] !== 'replace'
      || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
    return fail(403,'이 컴퓨터에서만 교체할 수 있습니다.');
  }
  const kind = new URLSearchParams(req.url.split('?')[1]).get('kind');
  const item = entries.find(m => m.kind === kind);
  if (!item || !/^media\/.+\.(mp4|png)$/i.test(item.src)) return fail(400,'지원하지 않는 항목입니다.');
  const file = path.resolve(root,item.src.slice(6));
  const png = file.toLowerCase().endsWith('.png');
  const length = Number(req.headers['content-length']);
  if (!file.startsWith(root+path.sep) || !Number.isSafeInteger(length) || length < 24 || length > (png ? 25 : 8192)*1024*1024) return fail(400,'경로 또는 용량을 확인하세요.');
  const temp = file+'.'+randomUUID()+'.part';
  try {
    await fs.promises.mkdir(path.dirname(file),{recursive:true});
    if (!(await fs.promises.realpath(path.dirname(file))).startsWith((await fs.promises.realpath(root))+path.sep)) return fail(400,'경로를 확인하세요.');
    const sink = fs.createWriteStream(temp,{flags:'wx'});
    await pipeline(req, sink);
    const head = Buffer.alloc(24);
    const handle = await fs.promises.open(temp,'r');
    try { await handle.read(head,0,24,0); } finally { await handle.close(); }
    if (sink.bytesWritten !== length || !(png ? head.subarray(0,8).toString('hex')==='89504e470d0a1a0a' : head.toString('ascii',4,8)==='ftyp')) {
      return fail(400,'파일 형식을 확인하세요.');
    }
    const dir = path.join(path.dirname(root),'backups',randomUUID(),path.dirname(item.src));
    if (fs.existsSync(file)) {
      await fs.promises.mkdir(dir,{recursive:true});
      await fs.promises.copyFile(file,path.join(dir,path.basename(file)));
    }
    await fs.promises.rename(temp,file);
    res.writeHead(204); res.end();
  } catch (err) {
    if (!res.destroyed) fail(500,'저장하지 못했습니다. 디스크 공간과 권한을 확인하세요.');
  } finally { await fs.promises.unlink(temp).catch(()=>{}); }
}
module.exports = replace;
