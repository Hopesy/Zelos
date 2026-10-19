import http from 'node:http';
let counter=0;
/** Only this loopback proxy has a path to the host broker. Browser/installer
 * containers run in --network none. CONNECT preserves the client's TLS. */
export async function networkProxy(send){
  const peers=new Map();
  const connect=(socket,host,port,start)=>{
    if(peers.size>=128){socket.destroy();return;}
    const id=++counter;socket.pause();peers.set(id,{socket,start});
    socket.on('data',body=>send({type:'tunnel-data',id,body:body.toString('base64')}));
    socket.on('close',()=>{if(peers.delete(id))send({type:'tunnel-close',id});});
    socket.on('error',()=>{if(peers.delete(id))send({type:'tunnel-close',id});});
    send({type:'connect',id,host,port});return id;
  };
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url);if(url.protocol!=='http:')throw Error();
      let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>20*1024*1024)throw Error();chunks.push(chunk);}
      const body=Buffer.concat(chunks),headers={...req.headers,host:url.host,connection:'close','content-length':String(body.length)};
      delete headers['proxy-authorization'];delete headers['proxy-connection'];delete headers['transfer-encoding'];
      // Switch this HTTP request to a raw stream; the origin sends a complete
      // response, including Set-Cookie and Content-Encoding, through unchanged.
      const socket=req.socket;
      const head=Buffer.from(`${req.method} ${url.pathname+url.search} HTTP/1.1\r\n`+Object.entries(headers).map(([k,v])=>`${k}: ${Array.isArray(v)?v.join(', '):v}`).join('\r\n')+'\r\n\r\n');
      connect(socket,url.hostname.replace(/^\[|\]$/g,''),Number(url.port)||80,id=>{send({type:'tunnel-data',id,body:Buffer.concat([head,body]).toString('base64')});});
      res.on('error',()=>{});
    }catch{res.writeHead(502);res.end();}
  });
  server.on('connect',(req,socket,head)=>{
    try{const url=new URL('http://'+req.url);connect(socket,url.hostname.replace(/^\[|\]$/g,''),Number(url.port)||443,id=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)send({type:'tunnel-data',id,body:head.toString('base64')});});}catch{socket.destroy();}
  });
  server.on('upgrade',(_req,socket)=>socket.destroy());
  server.on('clientError',(_error,socket)=>socket.destroy());
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  return {port:server.address().port,close:async()=>{
    for(const [id,peer]of peers){send({type:'tunnel-close',id});peer.socket.destroy();}
    peers.clear();server.closeAllConnections();await new Promise(done=>server.close(done));
  },receive:value=>{
    const peer=peers.get(value.id);if(!peer)return;
    if(value.type==='tunnel-ready'){peer.start(value.id);peer.socket.resume();}
    else if(value.type==='tunnel-data'){if(!peer.socket.write(Buffer.from(value.body,'base64'))){send({type:'tunnel-pause',id:value.id});peer.socket.once('drain',()=>send({type:'tunnel-resume',id:value.id}));}}
    else if(value.type==='tunnel-pause')peer.socket.pause();
    else if(value.type==='tunnel-resume')peer.socket.resume();
    else if(value.type==='tunnel-close'){peers.delete(value.id);peer.socket.end();}
  }};
}
