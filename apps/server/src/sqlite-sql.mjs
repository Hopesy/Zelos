// Compile Zelos's parameterized PostgreSQL query contract to SQLite.
// Values remain bound parameters. Unsupported syntax fails before execution.
import { parse } from 'pgsql-ast-parser';
import { sqliteCatalog } from './sqlite-catalog.mjs';
export const quote = value => '"' + String(value).replaceAll('"','""') + '"';
const literal = value => "'" + String(value).replaceAll("'","''") + "'";
export const typeOf = type => type==='ARRAY' ? 'array' : /json/.test(type) ? 'json' : /bool/.test(type) ? 'boolean' : /timestamp|date/.test(type) ? 'timestamp'
  : /bigint|int8/.test(type) ? 'bigint' : /numeric|decimal/.test(type) ? 'numeric' : /int|real|double|float/.test(type) ? 'number' : 'text';
const cache = new Map();
export function parseSql(sql) {
  if (cache.has(sql)) return cache.get(sql);
  // Protect literals, identifiers and comments while normalizing two grammar gaps.
  const protectedParts=[];
  let normalized=sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\r\n]*|\/\*[\s\S]*?\*\//g,part=>`__protected_${protectedParts.push(part)-1}__`);
  if (/@>|<@/.test(normalized)) throw Error('SQLite query contract does not support containment operators');
  normalized=normalized.replace(/\bIS\s+NOT\s+DISTINCT\s+FROM\b/gi,'@>').replace(/\bIS\s+DISTINCT\s+FROM\b/gi,'<@')
    .replace(/\bWITH\s+RECURSIVE\b/gi,'WITH').replace(/([\w)])-(?=\d)/g,'$1 - ')
    .replace(/\b\d+(?:\.\d+)?e[+-]?\d+\b/gi,n=>`CAST('${n}' AS double precision)`)
    .replace(/__protected_(\d+)__/g,(_,i)=>protectedParts[Number(i)]);
  const value=parse(normalized);
  if(cache.size>2000)cache.clear();cache.set(sql,value);return value;
}
const item=(sql,type='text')=>({sql,type});
const outputName=expr=>expr.type==='ref'?expr.name:expr.type==='call'?expr.function.name:expr.type==='cast'?outputName(expr.operand):'?column?';
export class SqliteCompiler {
  constructor(scope, tables=sqliteCatalog.tables) { this.scope=scope; this.tables=tables; }
  physical(name) { if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name))throw Error('Invalid SQLite table identifier');return this.scope+'__'+name; }
  context(parent) { return {parent, bindings:new Map(),ctes:new Map(parent?.ctes||[]), extraWhere:[]}; }
  tableColumns(name) { return this.tables[name]?.columns.map(c=>({name:c.name,type:typeOf(c.type)}))||[]; }
  bind(ctx,name,columns,extra={}) {ctx.bindings.set(name,{columns,...extra});}
  lookup(ctx,name,table) {
    for(let cursor=ctx;cursor;cursor=cursor.parent){
      if(table){const binding=cursor.bindings.get(table);if(binding){const col=binding.columns.find(c=>c.name===name);return {...col,binding,table};}}
      else {const matches=[...cursor.bindings].flatMap(([alias,binding])=>binding.columns.filter(c=>c.name===name).map(c=>({...c,binding,table:alias})));if(matches.length)return matches[0];}
    }
    return {name,type:'text'};
  }
  ref(node,ctx) {
    const found=this.lookup(ctx,node.name,node.table?.name);
    if(found.binding?.virtual?.[node.name])return found.binding.virtual[node.name];
    if(found.binding?.jsonEach){
      const [value,ordinal]=found.binding.jsonEach;
      if(node.name===ordinal)return item(`(${quote(found.table)}.key+1)`,'number');
      if(node.name===value){const text=found.binding.textElements;
        const alias=quote(found.table),raw=alias+'.value';
        // json_each has already decoded the container. Reading it again per row
        // would turn large model catalogs into quadratic work inside a transaction.
        const json=`CASE ${alias}.type WHEN 'object' THEN ${raw} WHEN 'array' THEN ${raw} WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'null' THEN 'null' ELSE json_quote(${raw}) END`;
        return item(text?`CASE ${alias}.type WHEN 'null' THEN NULL WHEN 'text' THEN ${raw} ELSE ${json} END`:json,text?'text':'json');}
    }
    return item((node.table&&!ctx.returning?quote(node.table.name)+'.':'')+(node.name==='*'?'*':quote(node.name)),found.type);
  }
  expr(node,ctx) {
    if(!node)throw Error('Missing SQL expression');
    const expr=n=>this.expr(n,ctx), e=expr;
    switch(node.type){
      case 'ref':return this.ref(node,ctx);
      case 'parameter':return item(node.name,'unknown');
      case 'string':return item(literal(node.value));
      case 'integer':case 'numeric':return item(String(node.value),'number');
      case 'boolean':return item(node.value?'1':'0','boolean');
      case 'null':return item('NULL','unknown');
      case 'keyword':if(node.keyword==='current_timestamp')return item('pg_now()','timestamp');throw Error('Unsupported SQL keyword: '+node.keyword);
      case 'list':return item('('+node.expressions.map(n=>e(n).sql).join(',')+')','list');
      case 'array':return item('json_array('+node.expressions.map(n=>e(n).sql).join(',')+')','array');
      case 'cast':{
        const source=e(node.operand),target=node.to.kind==='array'?'array':typeOf(node.to.name);
        if(node.to.name==='interval')return item(`pg_interval(${source.sql})`,'interval');
        if(target==='json')return item(`pg_json(${source.sql})`,'json');
        if(target==='boolean')return item(`pg_boolean(${source.sql})`,'boolean');
        if(target==='timestamp')return item(`pg_timestamp(${source.sql})`,'timestamp');
        if(target==='array')return item(source.sql,'array');
        if(target==='text')return item(source.type==='boolean'?`CASE ${source.sql} WHEN 1 THEN 'true' WHEN 0 THEN 'false' END`:`CAST(${source.sql} AS TEXT)`,'text');
        return item(`CAST(${source.sql} AS ${target==='bigint'||/int/.test(node.to.name)?'INTEGER':'REAL'})`,target);
      }
      case 'member':{const source=e(node.operand);return item(`${node.op==='->'?'pg_json_get':'pg_json_text'}(${source.sql},${literal(node.member)})`,node.op==='->'?'json':'text');}
      case 'unary':{const source=e(node.operand);return item(node.op.startsWith('IS ')?`(${source.sql} ${node.op})`:`(${node.op} ${source.sql})`,/IS|NOT/.test(node.op)?'boolean':source.type);}
      case 'binary':{
        const left=e(node.left),op=node.op;
        if(node.right.type==='call'&&node.right.function.name==='any'){
          if(!['=','!=','<>'].includes(op))throw Error('Unsupported ANY comparison');
          if(node.right.args[0].type==='array')return item(`(${left.sql} ${op==='='?'IN':'NOT IN'} (${node.right.args[0].expressions.map(n=>e(n).sql).join(',')}))`,'boolean');
          return item(`(${left.sql} ${op==='='?'IN':'NOT IN'} (SELECT value FROM json_each(${e(node.right.args[0]).sql})))`,'boolean');
        }
        const right=e(node.right);
        if(['=','!=','<>','<','>','<=','>=','@>','<@'].includes(op)&&(left.type==='timestamp'||right.type==='timestamp')){
          if(left.type!=='timestamp')left.sql=`pg_timestamp(${left.sql})`;
          if(right.type!=='timestamp')right.sql=`pg_timestamp(${right.sql})`;
        }
        if(op==='?')return item(`pg_json_has(${left.sql},${right.sql})`,'boolean');
        if(op==='#>>')return item(`pg_json_path_text(${left.sql},${right.sql})`);
        if(op==='@>'||op==='<@')return item(`(${left.sql} IS ${op==='<@'?'NOT ':''}${right.sql})`,'boolean');
        if(op==='AT TIME ZONE')return item(`pg_timezone(${left.sql},${right.sql})`,'timestamp');
        if(op==='||'&&(left.type==='json'||right.type==='json'))return item(`pg_json_concat(${left.sql},${right.sql})`,'json');
        if(op==='-'&&left.type==='json')return item(`pg_json_delete(${left.sql},${right.sql})`,'json');
        if(['+','-'].includes(op)&&left.type==='timestamp'){
          if(right.type==='timestamp'&&op==='-')return item(`(pg_epoch(${left.sql})-pg_epoch(${right.sql}))`,'interval');
          return item(`pg_timestamp_add(${left.sql},${op==='-'?'-':''}(${right.sql}))`,'timestamp');
        }
        if(/^(NOT )?ILIKE$/.test(op))return item(`(${op.startsWith('NOT')?'NOT ':''}pg_ilike(${left.sql},${right.sql}))`,'boolean');
        if(/^(NOT )?LIKE$/.test(op))return item(`(${op.startsWith('NOT')?'NOT ':''}pg_like(${left.sql},${right.sql}))`,'boolean');
        const boolean=['=','!=','<>','<','>','<=','>=','AND','OR','IN','NOT IN'].includes(op);
        return item(`(${left.sql} ${op} ${right.sql})`,boolean?'boolean':op==='||'?'text':left.type==='interval'||right.type==='interval'?'interval':'number');
      }
      case 'ternary':return item(`(${e(node.value).sql} ${node.op} ${e(node.lo).sql} AND ${e(node.hi).sql})`,'boolean');
      case 'case':{const branches=node.whens.map(w=>({when:e(w.when),value:e(w.value)})),other=node.else?e(node.else):item('NULL','unknown');
        return item(`CASE ${node.value?e(node.value).sql:''} ${branches.map(w=>`WHEN ${w.when.sql} THEN ${w.value.sql}`).join(' ')} ELSE ${other.sql} END`,branches.find(w=>w.value.type!=='unknown')?.value.type||other.type);}
      case 'extract':{if(node.field.name!=='epoch')throw Error('Unsupported EXTRACT field');const source=e(node.from);return item(source.type==='interval'?source.sql:`pg_epoch(${source.sql})`,'number');}
      case 'substring':return item(`substr(${e(node.value).sql},${node.from?e(node.from).sql:'1'}${node.for?','+e(node.for).sql:''})`);
      case 'call':return this.call(node,ctx);
      case 'select':case 'with':case 'union':case 'union all':{const query=this.statement(node,ctx);return item('('+query.sql+')',query.columns.length>1?'list':query.columns[0]?.type||'text');}
      default:throw Error('Unsupported SQLite expression: '+node.type);
    }
  }
  call(node,ctx){
    const name=node.function.name.toLowerCase(), args=node.args.map(n=>this.expr(n,ctx)),values=args.map(a=>a.sql);
    let functionName=name,type='text';
    if(name==='now'||name==='clock_timestamp')return item(name==='now'?'pg_now()':'pg_clock()','timestamp');
    if(name==='exists'){const q=this.statement(node.args[0],ctx);return item('EXISTS('+q.sql+')','boolean');}
    if(name==='pg_advisory_xact_lock')return item('NULL','unknown');
    if(name==='coalesce'||name==='nullif')type=args.find(a=>a.type!=='unknown')?.type||'unknown';
    else if(name==='jsonb_build_object'){functionName='pg_json_object';type='json';for(let i=1;i<values.length;i+=2)values[i]=this.jsonValue(args[i]);}
    else if(name==='jsonb_build_array'){functionName='pg_json_array';type='json';for(let i=0;i<values.length;i++)values[i]=this.jsonValue(args[i]);}
    else if(name==='jsonb_set'){functionName='pg_json_set';type='json';}
    else if(name==='jsonb_strip_nulls'){functionName='pg_json_strip_nulls';type='json';}
    else if(name==='jsonb_typeof'){functionName='pg_json_type';}
    else if(name==='jsonb_array_length'){functionName='json_array_length';type='number';}
    else if(name==='to_jsonb'){return item(this.jsonValue(args[0]),'json');}
    else if(name==='jsonb_agg'){functionName='pg_json_agg';values[0]=this.jsonValue(args[0]);type='json';}
    else if(name==='count'||name==='row_number'){type='bigint';}
    else if(name==='bool_or'){functionName='max';type='boolean';}
    else if(name==='bool_and'){functionName='min';type='boolean';}
    else if(['sum','min','max','lead','lag','first_value','last_value'].includes(name)){type=args[0]?.type||'number';if(name==='sum'&&type==='numeric')functionName='pg_numeric_sum';}
    else if(name==='greatest'||name==='least'){functionName='pg_'+name;type=args.find(a=>a.type!=='unknown')?.type||'number';}
    else if(name==='date_trunc'){functionName='pg_date_trunc';type='timestamp';}
    else if(name==='left'||name==='right'){functionName='pg_'+name;}
    else if(name==='strpos'){functionName='instr';type='number';}
    else if(name==='to_char'){functionName='pg_to_char';}
    else if(['length','char_length','abs','round','ceil','floor'].includes(name)){functionName=name==='char_length'?'length':name;type='number';}
    else if(!['coalesce','nullif','lower','upper','trim','replace','substr'].includes(name))throw Error('Unsupported SQLite function: '+name);
    let sql=`${functionName}(${node.distinct==='distinct'?'DISTINCT ':''}${values.join(',')}${node.orderBy?.length?' ORDER BY '+this.order(node.orderBy,ctx):''})`;
    if(node.filter)sql+=` FILTER (WHERE ${this.expr(node.filter,ctx).sql})`;
    if(node.over)sql+=` OVER (${node.over.partitionBy?.length?'PARTITION BY '+node.over.partitionBy.map(n=>this.expr(n,ctx).sql).join(',')+' ':''}${node.over.orderBy?.length?'ORDER BY '+this.order(node.over.orderBy,ctx):''})`;
    return item(sql,type);
  }
  jsonValue(value){return `pg_to_json(${value.sql},${literal(value.type)})`;}
  order(order,ctx){return order.map(o=>`${this.expr(o.by,ctx).sql} ${o.order||'ASC'} NULLS ${o.nulls||(o.order==='DESC'?'FIRST':'LAST')}`).join(',');}
  from(from,ctx){
    let sql='';
    for(const source of from||[]){let part;
      if(source.type==='table'){
        const name=source.name.name,alias=source.name.alias||name,cte=ctx.ctes.get(name);
        this.bind(ctx,alias,cte||this.tableColumns(name));part=quote(cte?name:this.physical(name))+' AS '+quote(alias);
      }else if(source.type==='statement'){
        if(source.lateral){
          if(source.statement.limit?.limit?.value!==1||source.join?.on?.value!==true)throw Error('SQLite lateral contract requires LIMIT 1 and ON true');
          const query=this.statement(source.statement,ctx),virtual={};
          query.columns.forEach((c,i)=>{const one=this.statement({...source.statement,columns:[source.statement.columns[i]]},ctx);virtual[c.name]=item('('+one.sql+')',c.type);});
          this.bind(ctx,source.alias,query.columns,{virtual});
          if(source.join?.type==='INNER JOIN')ctx.extraWhere.push('EXISTS('+query.sql+')');
          else if(source.join?.type!=='LEFT JOIN')throw Error('Unsupported SQLite lateral join');
          continue;
        }
        const query=this.statement(source.statement,ctx);this.bind(ctx,source.alias,query.columns);part='('+query.sql+') AS '+quote(source.alias);
      }else if(source.type==='call'&&source.function.name==='generate_series'){
        const alias=source.alias?.name||'generate_series',name=source.alias?.columns?.[0]?.name||alias,args=source.args.map(n=>this.expr(n,ctx));
        if(args.length===2)args.push(item('1','number'));
        this.bind(ctx,alias,[{name,type:args[0].type}],{virtual:{[name]:item(quote(alias)+'.value',args[0].type)}});
        part='json_each(pg_generate_series('+args.map(a=>a.sql).join(',')+')) AS '+quote(alias);
      }else if(source.type==='call'&&['jsonb_array_elements','jsonb_array_elements_text'].includes(source.function.name)){
        const alias=source.alias?.name||source.function.name,columns=source.alias?.columns?.map(c=>c.name)||[source.function.name];
        const jsonSource=this.expr(source.args[0],ctx).sql;
        this.bind(ctx,alias,columns.map((name,i)=>({name,type:i?'number':source.function.name.endsWith('_text')?'text':'json'})),{jsonEach:columns,jsonSource,textElements:source.function.name.endsWith('_text')});
        part='json_each('+jsonSource+') AS '+quote(alias);
      }else throw Error('Unsupported SQLite FROM: '+source.type);
      if(sql)sql+=source.join?' '+source.join.type+' ':', ';
      sql+=part;
      if(source.join?.on)sql+=' ON '+this.expr(source.join.on,ctx).sql;
      if(source.join?.using)sql+=' USING ('+source.join.using.map(c=>quote(c.name)).join(',')+')';
    }return sql;
  }
  projection(columns,ctx){
    return (columns||[]).flatMap(column=>{
      if(column.expr.type==='ref'&&column.expr.name==='*'){
        const tables=column.expr.table?[[column.expr.table.name,ctx.bindings.get(column.expr.table.name)]]:[...ctx.bindings];
        return tables.flatMap(([alias,binding])=>(binding?.columns||[]).map(c=>({name:c.name,...this.ref({type:'ref',table:{name:alias},name:c.name},ctx)})));
      }
      return [{name:column.alias?.name||outputName(column.expr),...this.expr(column.expr,ctx)}];
    });
  }
  statement(node,parent){
    const ctx=this.context(parent),e=n=>this.expr(n,ctx), selectList=cols=>cols.map(c=>c.sql+' AS '+quote(c.name)).join(',');
    if(node.type==='with'){
      const bindings=[];
      for(const bind of node.bind){
        const anchor=bind.statement.type==='union all'||bind.statement.type==='union'?bind.statement.left:bind.statement;
        ctx.ctes.set(bind.alias.name,this.statement(anchor,ctx).columns);
        const value=this.statement(bind.statement,ctx);ctx.ctes.set(bind.alias.name,value.columns);
        bindings.push(quote(bind.alias.name)+' AS ('+value.sql+')');
      }
      const body=this.statement(node.in,ctx);return {...body,sql:'WITH RECURSIVE '+bindings.join(',')+' '+body.sql};
    }
    if(node.type==='union'||node.type==='union all'){
      const left=this.statement(node.left,ctx),right=this.statement(node.right,ctx);return {sql:left.sql+' '+node.type.toUpperCase()+' '+right.sql,columns:left.columns};
    }
    if(node.type==='values')return {sql:'VALUES '+node.values.map(row=>'('+row.map(n=>e(n).sql).join(',')+')').join(','),columns:[]};
    if(node.type==='select'){
      if(!node.from?.length&&node.columns?.length===1&&node.columns[0].expr.type==='call'&&node.columns[0].expr.function.name==='generate_series'){
        const call=node.columns[0],args=call.expr.args.map(e),name=call.alias?.name||'generate_series';
        return {sql:'SELECT value AS '+quote(name)+' FROM json_each(pg_generate_series('+args.map(a=>a.sql).join(',')+'))',columns:[{name,type:args[0].type}]};
      }
      const from=this.from(node.from,ctx),columns=this.projection(node.columns,ctx);
      const conditions=[...(node.where?[e(node.where).sql]:[]),...ctx.extraWhere];
      const tail=(from?' FROM '+from:'')+(conditions.length?' WHERE '+conditions.map(c=>'('+c+')').join(' AND '):'')
        +(node.groupBy?.length?' GROUP BY '+node.groupBy.map(n=>e(n).sql).join(','):'')+(node.having?' HAVING '+e(node.having).sql:'');
      const limit=node.limit?(node.limit.limit?' LIMIT '+e(node.limit.limit).sql:node.limit.offset?' LIMIT -1':'')+(node.limit.offset?' OFFSET '+e(node.limit.offset).sql:''):'';
      if(Array.isArray(node.distinct)){
        const order=node.orderBy||node.distinct.map(by=>({by})),sorts=order.map((o,i)=>({name:'__zelos_sort_'+i,...e(o.by)}));
        const ranked='SELECT '+selectList([...columns,...sorts])+',ROW_NUMBER() OVER (PARTITION BY '+node.distinct.map(n=>e(n).sql).join(',')+' ORDER BY '+this.order(order,ctx)+') AS __zelos_rank'+tail;
        return {sql:'SELECT '+columns.map(c=>quote(c.name)).join(',')+' FROM ('+ranked+') WHERE __zelos_rank=1 ORDER BY '+sorts.map((c,i)=>quote(c.name)+' '+(order[i].order||'ASC')+' NULLS '+(order[i].nulls||(order[i].order==='DESC'?'FIRST':'LAST'))).join(',')+limit,columns};
      }
      return {sql:'SELECT '+(node.distinct==='distinct'?'DISTINCT ':'')+selectList(columns)+tail+(node.orderBy?.length?' ORDER BY '+this.order(node.orderBy,ctx):'')+limit,columns};
    }
    if(['insert','update','delete'].includes(node.type)){
      const target=node.into||node.table||node.from,name=target.name,alias=target.alias||name,table=quote(this.physical(name));
      this.bind(ctx,alias,this.tableColumns(name));this.bind(ctx,'excluded',this.tableColumns(name));
      let sql;
      const coerce=(value,column)=>{const type=this.tableColumns(name).find(c=>c.name===column)?.type;return type==='json'?`pg_json(${value.sql})`:type==='timestamp'?`pg_timestamp(${value.sql})`:value.sql;};
      const sets=values=>values.map(s=>quote(s.column.name)+'='+coerce(e(s.value),s.column.name)).join(',');
      if(node.type==='insert'){
        const source=node.insert.type==='values'&&node.columns?{sql:'VALUES '+node.insert.values.map(row=>'('+row.map((n,i)=>coerce(e(n),node.columns[i].name)).join(',')+')').join(',')}:this.statement(node.insert,ctx);
        sql='INSERT INTO '+table+' AS '+quote(alias)+(node.columns?'('+node.columns.map(c=>quote(c.name)).join(',')+')':'')+' '+source.sql;
        if(node.onConflict){const conflict=node.onConflict;
          if(conflict.on?.type==='on constraint')throw Error('Unsupported SQLite conflict constraint');
          sql+=' ON CONFLICT'+(conflict.on?'('+conflict.on.exprs.map(n=>e(n).sql).join(',')+')':'')+' '+(conflict.do==='do nothing'?'DO NOTHING':'DO UPDATE SET '+sets(conflict.do.sets));
          if(conflict.where)sql+=' WHERE '+e(conflict.where).sql;
        }
      }else if(node.type==='update'){
        const from=node.from?this.from([node.from],ctx):'';sql='UPDATE '+table+' AS '+quote(alias)+' SET '+sets(node.sets)+(from?' FROM '+from:'')+(node.where?' WHERE '+e(node.where).sql:'');
      }else sql='DELETE FROM '+table+' AS '+quote(alias)+(node.where?' WHERE '+e(node.where).sql:'');
      ctx.bindings.delete('excluded');ctx.returning=true;
      const columns=this.projection(node.returning,ctx);
      if(columns.length)sql+=' RETURNING '+selectList(columns);
      return {sql,columns};
    }
    throw Error('Unsupported SQLite statement: '+node.type);
  }
  compile(sql){const parsed=parseSql(sql);if(parsed.length!==1)throw Error('SQLite query requires one statement');return this.statement(parsed[0]);}
  expression(sql,table){const ctx=this.context();if(table)this.bind(ctx,table,this.tableColumns(table));const [parsed]=parseSql('SELECT '+sql);return this.expr(parsed.columns[0].expr,ctx).sql;}
}
