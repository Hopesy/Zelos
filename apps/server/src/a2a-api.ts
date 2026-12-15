import { Body, Controller, Delete, Get, Inject, Param, Post, Req, Res, Query, BadRequestException, NotFoundException } from '@nestjs/common';
import { TaskNotFoundError } from '@a2a-js/sdk/errors';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AgentCard } from '@a2a-js/sdk';
import { JsonRpcTransportHandler, ServerCallContext, validateVersion } from '@a2a-js/sdk/server';
import { Public, type Request } from './auth.js';
import { A2AAuth } from './a2a-auth.js';
import { A2AService } from './a2a-service.js';
import { A2AActivity } from './a2a-activity.js';
import { ModelsService } from './models.js';
import {Config} from './config.js';
import {ManagedModelConfigurations,managedConfigurationRequest} from './managed-model-configurations.js';
import { createReadStream } from './guarded-fs.mjs';
import { once } from 'node:events';
const projectError=(error:unknown):never=>{if(error instanceof TaskNotFoundError)throw new NotFoundException('项目不存在');throw error;};

@Controller()
export class A2AController {
  constructor(@Inject(A2AService) private service:A2AService,@Inject(A2AAuth) private auth:A2AAuth,@Inject(A2AActivity) private activity:A2AActivity,
    @Inject(ModelsService) private models:ModelsService,@Inject(Config) private config:Config){}
  @Post('api/a2a/model-configurations/:action') @Public()
  async configuration(@Req() req:Request,@Param('action') action:string,@Body() body:unknown){
    const who=await this.auth.authenticate(req.headers.authorization),parsed=managedConfigurationRequest.safeParse(body);
    if(!parsed.success)throw new BadRequestException('模型配置字段无效');
    const manager=new ManagedModelConfigurations(this.models,this.config),value=parsed.data;
    if(action==='identity')return {accountId:who.owner_id};
    if(action==='inspect')return manager.inspect(who.owner_id,value.profile);
    if(action==='capabilities')return manager.capabilities(who.owner_id,value.model,value.profile?await manager.base(who.owner_id,value.profile):undefined,value.protocol,value.connectionMode);
    if(action==='publish')return manager.publish(who.owner_id,value);
    if(action==='default')return manager.actualDefault(who.owner_id);
    if(action==='test')return manager.test(who.owner_id,value);
    throw new NotFoundException('模型配置操作不存在');
  }
  @Post('api/a2a/model-configurations/pin') @Public()
  async pinConfiguration(@Req() req:Request,@Body() body:unknown){
    const who=await this.auth.authenticate(req.headers.authorization);
    const value=z.object({profile:z.string().min(1).max(64).optional()}).strict().safeParse(body);
    if(!value.success)throw new BadRequestException('模型配置引用无效');
    return this.models.profiles.pin(who.owner_id,value.data.profile);
  }
  @Get('api/a2a/runtime') @Public()
  async runtime(@Req() req:Request){
    const who=await this.auth.authenticate(req.headers.authorization);
    return this.service.runtime(who.owner_id);
  }
  @Get('api/service/runtime')
  sessionRuntime(@Req() req:Request){return this.service.runtime(req.user.id);}
  @Get('api/a2a/tasks/:id/activity') @Public()
  async activities(@Req() req:Request,@Res({passthrough:true}) reply:FastifyReply,@Param('id') id:string,@Query('after') after?:string,@Query('limit') limit?:string){
    const who=await this.auth.authenticate(req.headers.authorization);
    reply.header('Cache-Control','private, no-store');
    return this.activity.list(who.owner_id,id,after,limit);
  }
  @Get('.well-known/agent-card.json') @Public()
  async card(){return AgentCard.toJSON(await this.service.getAgentCard());}
  @Get('api/a2a/credentials') credentials(@Req() req:Request){return this.auth.list(req.user.id);}
  @Post('api/a2a/credentials') credential(@Req() req:Request,@Body() body:unknown){
    const value=z.object({name:z.string().trim().min(1).max(80),permissionMode:z.enum(['default','full']).default('default')}).strict().safeParse(body);
    if(!value.success)throw new BadRequestException('请提供凭证名称和有效权限');
    return this.auth.create(req.user.id,value.data.name,value.data.permissionMode);
  }
  @Delete('api/a2a/credentials/:id') revoke(@Req() req:Request,@Param('id') id:string){return this.auth.revoke(req.user.id,id);}
  @Post('api/a2a/files') @Public()
  async upload(@Req() req:Request){
    const who=await this.auth.authenticate(req.headers.authorization);
    const file=await req.file({limits:{fileSize:this.service.uploadBytes,files:1,fields:0}});
    if(!file)throw new BadRequestException('请选择文件');
    const bytes=await file.toBuffer();
    if(file.file.truncated)throw new BadRequestException('文件超过上传限制');
    return this.service.upload(who.owner_id,file.filename,bytes);
  }
  @Get('api/a2a/files/:id') @Public()
  async download(@Req() req:Request,@Res() reply:FastifyReply,@Param('id') id:string){
    const who=await this.auth.authenticate(req.headers.authorization),file=await this.service.file(who.owner_id,id).catch(error=>{if(error instanceof TaskNotFoundError)throw new NotFoundException('文件不存在');throw error;});
    reply.header('Content-Type',file.mime||'application/octet-stream').header('Content-Length',file.size)
      .header('Cache-Control','private, no-store').header('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    return reply.send(createReadStream(file.path));
  }
  @Get('api/a2a/tasks/:id/project-manifest') @Public()
  async projectManifest(@Req() req:Request,@Param('id') id:string){
    const who=await this.auth.authenticate(req.headers.authorization);return this.service.projectManifest(who.owner_id,id).catch(projectError);
  }
  @Get('api/a2a/tasks/:id/project-output') @Public()
  async projectOutput(@Req() req:Request,@Param('id') id:string){
    const who=await this.auth.authenticate(req.headers.authorization);return this.service.projectOutput(who.owner_id,id).catch(projectError);
  }
  @Get('api/a2a/tasks/:id/project-output/:name') @Public()
  async projectOutputDocument(@Req() req:Request,@Res() reply:FastifyReply,@Param('id') id:string,@Param('name') name:string){
    const who=await this.auth.authenticate(req.headers.authorization),controller=new AbortController(),close=()=>controller.abort();reply.raw.once('close',close);
    try{const value=await this.service.projectOutputDocument(who.owner_id,id,name,controller.signal).catch(projectError);
      reply.header('Content-Type',name==='archive.zip'?'application/zip':name.endsWith('.json')?'application/json; charset=utf-8':'text/plain; charset=utf-8')
        .header('Cache-Control','private, no-store').header('Content-Disposition',`attachment; filename="${name}"`);
      return reply.send(value);
    }catch(error){reply.raw.off('close',close);throw error;}
  }
  @Get('api/a2a/tasks/:id/project-archive') @Public()
  async projectArchive(@Req() req:Request,@Res() reply:FastifyReply,@Param('id') id:string){
    const who=await this.auth.authenticate(req.headers.authorization),controller=new AbortController(),close=()=>controller.abort();
    reply.raw.once('close',close);
    try{
      const stream=await this.service.projectArchive(who.owner_id,id,controller.signal).catch(projectError);
      reply.header('Content-Type','application/zip').header('Cache-Control','private, no-store')
        .header('Content-Disposition',`attachment; filename="project-${id}.zip"`);
      return reply.send(stream);
    }catch(error){reply.raw.off('close',close);throw error;}
  }
  @Post('api/a2a') @Public()
  async rpc(@Req() req:Request,@Res() reply:FastifyReply,@Body() body:Record<string,unknown>){
    const who=await this.auth.authenticate(req.headers.authorization),controller=new AbortController();
    const closed=()=>controller.abort();reply.raw.once('close',closed);
    const context=new ServerCallContext({user:{isAuthenticated:true,userName:who.owner_id},
      requestedVersion:String(req.headers['a2a-version']||'0.3'),state:new Map<string,unknown>([['principal',who],['signal',controller.signal]])});
    reply.header('A2A-Version','1.0').header('Cache-Control','no-store');
    try{
      let result:Awaited<ReturnType<JsonRpcTransportHandler['handle']>>;
      try{validateVersion(context.requestedVersion,await this.service.getAgentCard(),'JSONRPC');result=await new JsonRpcTransportHandler(this.service).handle(body,context);}
      catch(error){return reply.code(200).send({jsonrpc:'2.0',id:body?.id??null,error:JsonRpcTransportHandler.mapToJSONRPCError(error)});}
      if(!(Symbol.asyncIterator in result))return reply.code(200).send(result);
      // Read the first event before committing SSE headers, so malformed
      // submissions still return a regular JSON-RPC error response.
      const first=await result.next();
      if(first.done)return reply.code(200).send({jsonrpc:'2.0',id:body?.id??null,error:{code:-32603,message:'Empty task stream'}});
      if('error' in first.value)return reply.code(200).send(first.value);
      reply.hijack();reply.raw.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform',
        'Connection':'keep-alive','X-Accel-Buffering':'no','A2A-Version':'1.0'});
      const heartbeat=setInterval(()=>{if(!controller.signal.aborted)reply.raw.write(': heartbeat\n\n');},15000);
      try{
        let event:IteratorResult<typeof first.value,void>=first;
        while(!event.done&&!controller.signal.aborted){
          if(!reply.raw.write(`data: ${JSON.stringify(event.value)}\n\n`))await once(reply.raw,'drain',{signal:controller.signal});
          event=await result.next();
        }
      }catch(error){
        if(!controller.signal.aborted&&!reply.raw.destroyed)reply.raw.write(`data: ${JSON.stringify({jsonrpc:'2.0',id:body?.id??null,error:JsonRpcTransportHandler.mapToJSONRPCError(error)})}\n\n`);
      }
      finally{clearInterval(heartbeat);await result.return();if(!reply.raw.destroyed)reply.raw.end();}
    }catch(error){
      if(!controller.signal.aborted&&!reply.raw.headersSent)return reply.code(200).send({jsonrpc:'2.0',id:body?.id??null,error:JsonRpcTransportHandler.mapToJSONRPCError(error)});
    }finally{reply.raw.off('close',closed);}
  }
}
