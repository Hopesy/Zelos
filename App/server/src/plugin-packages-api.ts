import {Controller,Get,Post,Body,Req,Param,Inject,BadRequestException} from '@nestjs/common';import {z} from 'zod';import {PluginPackages} from './plugin-packages.js';
import {packageFiltersSchema,packageInstallationSchema} from './plugin-source.js';
import {RouteConfig} from '@nestjs/platform-fastify';
const request=z.discriminatedUnion('action',[
 z.object({action:z.literal('install'),source:z.string().max(4096),filters:packageFiltersSchema.optional(),installation:packageInstallationSchema.optional(),bundle:z.object({entry:z.string(),files:z.array(z.object({path:z.string(),data:z.string()})).max(4096)}).optional(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('update'),id:z.uuid(),installation:packageInstallationSchema.optional(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('configure'),id:z.uuid(),filters:packageFiltersSchema,idempotencyKey:z.uuid()}),
 z.object({action:z.literal('remove'),id:z.uuid(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('enable'),id:z.uuid(),enabled:z.boolean(),idempotencyKey:z.uuid()}),
]);
@Controller(['api/plugins','api/workspaces/:id/plugins'])
export class PluginPackagesController {
 constructor(@Inject(PluginPackages)private packages:PluginPackages){}
 @Get()list(@Req()req:any,@Param('id')id:string){return this.packages.list(req.user.id,id);}
 @Post()@RouteConfig({bodyLimit:48*1024*1024})change(@Req()req:any,@Body()body:any){const parsed=request.safeParse(body);if(!parsed.success)throw new BadRequestException('扩展包操作参数无效');return this.packages.change(req.user.id,parsed.data);}
 @Post('cancel')cancel(@Req()req:any,@Param('id')id:string,@Body()body:any){const parsed=z.object({id:z.uuid()}).safeParse(body);if(!parsed.success)throw new BadRequestException('插件操作标识无效');return this.packages.cancel(req.user.id,id,parsed.data.id);}
}
