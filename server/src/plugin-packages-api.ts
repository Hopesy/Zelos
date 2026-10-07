import {Controller,Get,Post,Body,Req,Param,Inject,BadRequestException} from '@nestjs/common';import {z} from 'zod';import {PluginPackages} from './plugin-packages.js';
import {packageFiltersSchema,packageInstallationSchema} from './plugin-source.js';
const request=z.discriminatedUnion('action',[
 z.object({action:z.literal('install'),source:z.string().max(4096),scope:z.enum(['workspace','personal']).optional(),filters:packageFiltersSchema.optional(),installation:packageInstallationSchema.optional(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('update'),id:z.uuid(),installation:packageInstallationSchema.optional(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('configure'),id:z.uuid(),filters:packageFiltersSchema,idempotencyKey:z.uuid()}),
 z.object({action:z.literal('remove'),id:z.uuid(),idempotencyKey:z.uuid()}),
 z.object({action:z.literal('enable'),id:z.uuid(),enabled:z.boolean(),idempotencyKey:z.uuid()}),
]);
@Controller('api/workspaces/:id/plugins')
export class PluginPackagesController {
 constructor(@Inject(PluginPackages)private packages:PluginPackages){}
 @Get()list(@Req()req:any,@Param('id')id:string){return this.packages.list(req.user.id,id);}
 @Post()change(@Req()req:any,@Param('id')id:string,@Body()body:any){const parsed=request.safeParse(body);if(!parsed.success)throw new BadRequestException('插件操作参数无效');return this.packages.change(req.user.id,id,parsed.data);}
 @Post('cancel')cancel(@Req()req:any,@Param('id')id:string,@Body()body:any){const parsed=z.object({id:z.uuid()}).safeParse(body);if(!parsed.success)throw new BadRequestException('插件操作标识无效');return this.packages.cancel(req.user.id,id,parsed.data.id);}
 @Post('override')override(@Req()req:any,@Param('id')id:string,@Body()body:unknown){const parsed=z.object({id:z.uuid(),enabled:z.boolean().nullable().optional(),filters:packageFiltersSchema.nullable().optional()}).strict().safeParse(body);if(!parsed.success)throw new BadRequestException('继承规则无效');return this.packages.override(req.user.id,id,parsed.data);}
}
