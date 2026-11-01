export function canonical(value) {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
const json=value=>value===null?null:JSON.parse(value);
export function timestamp(value){
  if(value===null)return null;
  const text=String(value),exact=text.match(/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00(?::?00)?)$/);
  if(exact)return `${exact[1]}T${exact[2]}.${(exact[3]||'').padEnd(6,'0')}Z`;
  return new Date(value).toISOString().replace(/\.(\d{3})Z$/,'.$1000Z');
}
const path=value=>String(value).replace(/^\{|\}$/g,'').split(',');
function interval(value){
  const calendar=String(value).match(/^\s*([+-]?\d+)\s*(months?|years?)\s*$/i);if(calendar)return calendar[2].toLowerCase().replace(/s$/,'')+':'+calendar[1];
  const match=String(value).match(/^\s*([+-]?[\d.]+)\s*(microseconds?|milliseconds?|seconds?|minutes?|hours?|days?|weeks?)\s*$/i);
  if(!match)throw Error('Unsupported SQL interval: '+value);
  return Number(match[1])*({microsecond:.000001,millisecond:.001,second:1,minute:60,hour:3600,day:86400,week:604800}[match[2].toLowerCase().replace(/s$/,'')]);
}
function addTimestamp(value,delta){
  const input=timestamp(value),d=new Date(input);
  if(typeof delta==='string'&&/^(month|year):/.test(delta)){
    const [unit,n]=delta.split(':'),day=d.getUTCDate();d.setUTCDate(1);
    unit==='month'?d.setUTCMonth(d.getUTCMonth()+Number(n)):d.setUTCFullYear(d.getUTCFullYear()+Number(n));
    const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));
    return timestamp(d.toISOString()).slice(0,23)+input.slice(23);
  }
  const micros=BigInt(d.getTime())*1000n+BigInt(input.slice(23,26))+BigInt(Math.round(Number(delta)*1000000));
  const remainder=(micros%1000000n+1000000n)%1000000n,seconds=(micros-remainder)/1000000n;
  return new Date(Number(seconds)*1000).toISOString().slice(0,19)+'.'+String(remainder).padStart(6,'0')+'Z';
}
function at(value,key){if(value===null||value===undefined)return undefined;if(Array.isArray(value)&&/^-?\d+$/.test(key)){const i=Number(key);return value[i<0?value.length+i:i];}return typeof value==='object'?Object.hasOwn(value,key)?value[key]:undefined:undefined;}
export function registerFunctions(db,now){
  const scalar=(name,fn,options={})=>db.function(name,{deterministic:true,...options},fn);
  scalar('pg_now',()=>timestamp(now()),{deterministic:false});scalar('pg_clock',()=>timestamp(new Date().toISOString()),{deterministic:false});
  scalar('pg_timestamp',timestamp);
  scalar('pg_epoch',value=>value===null?null:new Date(value).getTime()/1000);
  scalar('pg_interval',value=>value===null?null:interval(value));
  scalar('pg_timestamp_add',(date,seconds)=>date===null||seconds===null?null:addTimestamp(date,seconds));
  scalar('pg_boolean',value=>{if(value===null)return null;if([1,'1',true,'true','t','yes','on'].includes(value))return 1;if([0,'0',false,'false','f','no','off'].includes(value))return 0;throw Error('Invalid boolean');});
  scalar('pg_json',value=>value===null?null:canonical(json(value)));
  scalar('pg_to_json',(value,type)=>value===null?'null':type==='json'||type==='array'?canonical(json(value)):type==='boolean'?canonical(Boolean(value)):canonical(value));
  scalar('pg_json_get',(value,key)=>{const result=at(json(value),key);return result===undefined?null:canonical(result);});
  scalar('pg_json_text',(value,key)=>{const result=at(json(value),key);return result===undefined||result===null?null:typeof result==='string'?result:canonical(result);});
  scalar('pg_json_path_text',(value,keys)=>{let result=json(value);for(const key of path(keys))result=at(result,key);return result===undefined||result===null?null:typeof result==='string'?result:canonical(result);});
  scalar('pg_json_concat',(a,b)=>{if(a===null||b===null)return null;const x=json(a),y=json(b);return canonical(x&&y&&typeof x==='object'&&typeof y==='object'&&!Array.isArray(x)&&!Array.isArray(y)?{...x,...y}:[...(Array.isArray(x)?x:[x]),...(Array.isArray(y)?y:[y])]);});
  scalar('pg_json_delete',(value,key)=>{if(value===null)return null;const parsed=json(value);if(Array.isArray(parsed))return canonical(parsed.filter(v=>v!==key));if(parsed&&typeof parsed==='object'){delete parsed[key];return canonical(parsed);}throw Error('JSON deletion requires object or array');});
  scalar('pg_json_set',(...args)=>{let [value,keys,replacement,create=1]=args;if(value===null||replacement===null)return null;const root=json(value),parts=path(keys);let cursor=root;
    for(const part of parts.slice(0,-1)){cursor=at(cursor,part);if(cursor===undefined||cursor===null)return canonical(root);}
    if(cursor&&typeof cursor==='object'&&(create||Object.hasOwn(cursor,parts.at(-1))))cursor[parts.at(-1)]=json(replacement);return canonical(root);
  },{varargs:true});
  scalar('pg_json_strip_nulls',value=>{if(value===null)return null;const strip=v=>Array.isArray(v)?v.map(strip):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,v])=>v!==null).map(([k,v])=>[k,strip(v)])):v;return canonical(strip(json(value)));});
  scalar('pg_json_type',value=>{if(value===null)return null;const v=json(value);return v===null?'null':Array.isArray(v)?'array':typeof v;});
  scalar('pg_json_has',(value,key)=>{if(value===null||key===null)return null;const v=json(value);return (Array.isArray(v)?v.includes(key):v&&typeof v==='object'?Object.hasOwn(v,key):v===key)?1:0;});
  scalar('pg_left',(value,n)=>value===null||n===null?null:Array.from(value).slice(0,Number(n)).join(''));
  scalar('pg_right',(value,n)=>value===null||n===null?null:Number(n)===0?'':Array.from(value).slice(-Number(n)).join(''));
  scalar('pg_to_char',(value,format)=>{if(value===null)return null;const stamp=timestamp(value);if(format==='YYYY-MM-DD"T"HH24:MI:SS.US"Z"')return stamp;if(format==='YYYY-MM-DD"T"HH24:MI:SS')return stamp.slice(0,19);throw Error('Unsupported timestamp format');});
  scalar('pg_generate_series',(start,end,step)=>{if(start===null||end===null||step===null)return '[]';const dates=typeof start==='string',rows=[];let value=dates?timestamp(start):Number(start);const last=dates?timestamp(end):Number(end);if((dates?addTimestamp(value,step):value+Number(step))<=value)throw Error('Series requires a positive step');while(value<=last){if(rows.length>=10000)throw Error('Series exceeds 10000 rows');rows.push(value);value=dates?addTimestamp(value,step):value+Number(step);}return canonical(rows);});
  scalar('pg_json_object',(...args)=>{if(args.length%2)throw Error('Odd JSON object argument count');const out={};for(let i=0;i<args.length;i+=2){if(args[i]===null)throw Error('Null JSON object key');Object.defineProperty(out,String(args[i]),{value:json(args[i+1]),enumerable:true,writable:true,configurable:true});}return canonical(out);},{varargs:true});
  scalar('pg_json_array',(...args)=>canonical(args.map(json)),{varargs:true});
  db.aggregate('pg_json_agg',{start:()=>[],step:(state,value)=>{state.push(json(value));return state;},result:state=>state.length?canonical(state):null});
  db.aggregate('pg_numeric_sum',{start:()=>({total:0n,count:0}),step:(state,value)=>{if(value!==null){const [whole,fraction='']=String(value).replace(/^-/,'').split('.');state.total+=(String(value).startsWith('-')?-1n:1n)*(BigInt(whole)*1000000000n+BigInt((fraction+'000000000').slice(0,9)));state.count++;}return state;},result:state=>{if(!state.count)return null;const n=state.total<0n?-state.total:state.total;return (state.total<0n?'-':'')+(n/1000000000n)+'.'+String(n%1000000000n).padStart(9,'0');}});
  for(const name of ['greatest','least'])scalar('pg_'+name,(...args)=>{const values=args.filter(v=>v!==null);if(!values.length)return null;return values.reduce((a,b)=>(name==='greatest'?a>b:a<b)?a:b);},{varargs:true});
  for(const name of ['pg_like','pg_ilike'])scalar(name,(value,pattern)=>{if(value===null||pattern===null)return null;let source='^',escape=false;for(const c of String(pattern)){if(!escape&&c==='\\'){escape=true;continue;}source+=!escape&&c==='%'?'[\\s\\S]*':!escape&&c==='_'?'[\\s\\S]':c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');escape=false;}if(escape)throw Error('Trailing LIKE escape');return new RegExp(source+'$',name==='pg_ilike'?'iu':'u').test(value)?1:0;});
  scalar('pg_timezone',(value,zone)=>{if(value===null||zone===null)return null;const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value));const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));return timestamp(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.${timestamp(value).slice(20,26)}Z`);});
  scalar('pg_date_trunc',(unit,value)=>{if(value===null)return null;const d=new Date(value);if(['day','week','month','year'].includes(unit))d.setUTCHours(0,0,0,0);else if(unit==='hour')d.setUTCMinutes(0,0,0);else if(unit==='minute')d.setUTCSeconds(0,0);else throw Error('Unsupported date_trunc unit');if(unit==='week')d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);if(['month','year'].includes(unit))d.setUTCDate(1);if(unit==='year')d.setUTCMonth(0);return timestamp(d.toISOString());});
}
