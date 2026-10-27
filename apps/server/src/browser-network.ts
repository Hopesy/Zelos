import {lookup} from 'node:dns/promises';
import {connect,type Socket} from 'node:net';
import {publicAddress,remoteUrl,resolveSyntheticAddresses} from './http.js';
export async function browserAddress(host:string,port:number){
  const value=host.includes(':')?`[${host}]`:host;
  remoteUrl(`http://${value}:${port}`);
  const addresses=await resolveSyntheticAddresses(host,await lookup(host,{all:true,verbatim:true}),AbortSignal.timeout(10000));
  const localTest=process.env.NODE_ENV==='test'&&process.env.ZELOS_TEST_ALLOW_LOOPBACK==='true';
  if(!addresses.length||addresses.some(a=>!publicAddress(a.address)&&!(localTest&&['127.0.0.1','::1'].includes(a.address))))throw Error('Private browser destination blocked');
  return addresses[0]!;
}
export class BrowserNetwork {
  private peers=new Map<number,Socket>();
  private pending=new Map<number,object>();
  private closed=false;
  constructor(private send:(value:any)=>boolean,private drain:(resume:()=>void)=>void,private authorized:()=>Promise<boolean>){}
  async receive(value:any){
    if(this.closed)return;
    if(value.type==='connect'){
      const token={};
      try{
        if(this.peers.size+this.pending.size>=128||!Number.isSafeInteger(value.id)||value.id<1||this.peers.has(value.id)||this.pending.has(value.id)||typeof value.host!=='string'||value.host.length>253||!Number.isInteger(value.port))throw Error();
        // Reserve before awaiting authority/DNS. A closed or duplicated request
        // cannot create an untracked connection after those awaits settle.
        this.pending.set(value.id,token);
        if(!await this.authorized())throw Error();
        const address=await browserAddress(value.host,value.port);
        if(this.closed||this.pending.get(value.id)!==token)return;
        if(!await this.authorized())throw Error();
        if(this.closed||this.pending.get(value.id)!==token)return;
        this.pending.delete(value.id);
        const socket=connect({host:address.address,port:value.port,family:address.family});this.peers.set(value.id,socket);
        const deadline=setTimeout(()=>socket.destroy(),20000);
        socket.once('connect',()=>{clearTimeout(deadline);if(!this.closed)this.send({type:'tunnel-ready',id:value.id});});
        socket.setTimeout(60000,()=>socket.destroy());
        socket.on('data',body=>{if(!this.send({type:'tunnel-data',id:value.id,body:body.toString('base64')})){socket.pause();this.drain(()=>socket.resume());}});
        const end=()=>{clearTimeout(deadline);if(this.peers.get(value.id)===socket){this.peers.delete(value.id);this.send({type:'tunnel-close',id:value.id});}};
        socket.on('error',end);socket.on('close',end);
      }catch{this.pending.delete(value.id);this.peers.get(value.id)?.destroy();this.send({type:'tunnel-close',id:value.id});}
    }else if(value.type==='tunnel-data'){
      const socket=this.peers.get(value.id);if(socket&&!socket.destroyed&&typeof value.body==='string'&&value.body.length<=32*1024*1024&&!socket.write(Buffer.from(value.body,'base64'))){this.send({type:'tunnel-pause',id:value.id});socket.once('drain',()=>this.send({type:'tunnel-resume',id:value.id}));}
    }else if(value.type==='tunnel-pause')this.peers.get(value.id)?.pause();
    else if(value.type==='tunnel-resume')this.peers.get(value.id)?.resume();
    else if(value.type==='tunnel-close'){this.pending.delete(value.id);this.peers.get(value.id)?.destroy();this.peers.delete(value.id);}
  }
  close(){this.closed=true;this.pending.clear();for(const socket of this.peers.values())socket.destroy();this.peers.clear();}
}
