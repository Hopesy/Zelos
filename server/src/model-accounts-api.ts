import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Request } from './auth.js';
import { ModelAccounts } from './model-accounts.js';
import { ModelsService } from './models.js';
import { modelOptionsSchema } from './agent-policy.js';
const parse=<T>(schema:z.ZodType<T>,body:unknown)=>{const result=schema.safeParse(body);if(!result.success)throw new BadRequestException('登录参数无效');return result.data;};
@Controller('api/model-accounts')
export class ModelAccountsController {
  constructor(@Inject(ModelAccounts) private accounts:ModelAccounts,@Inject(ModelsService) private models:ModelsService){}
  @Get() list(@Req() req:Request){return this.accounts.list(req.user.id);}
  @Get('flows/:id') state(@Req() req:Request,@Param('id') id:string){return this.accounts.state(req.user.id,id);}
  @Post('flows/:id/answer') answer(@Req() req:Request,@Param('id') id:string,@Body() body:unknown){const value=parse(z.object({promptId:z.uuid(),value:z.string().max(16000)}).strict(),body);return this.accounts.answer(req.user.id,id,value.promptId,value.value);}
  @Delete('flows/:id') cancel(@Req() req:Request,@Param('id') id:string){return this.accounts.cancel(req.user.id,id);}
  @Get(':provider/models') catalog(@Req() req:Request,@Param('provider') provider:string){return this.accounts.models(req.user.id,provider);}
  @Post(':provider/models/refresh') refresh(@Req() req:Request,@Param('provider') provider:string){return this.accounts.refreshModels(req.user.id,provider);}
  @Post(':provider/login') login(@Req() req:Request,@Param('provider') provider:string,@Body() body:unknown){return this.accounts.start(req.user.id,provider,parse(z.object({type:z.enum(['oauth','api_key'])}).strict(),body).type);}
  @Post(':provider/select') select(@Req() req:Request,@Param('provider') provider:string,@Body() body:unknown){return this.models.selectAccount(req.user.id,provider,parse(z.object({modelIds:z.array(z.string().min(1).max(200)).min(1).max(100)}).strict(),body).modelIds);}
  @Post(':provider/options') options(@Req() req:Request,@Param('provider') provider:string,@Body() body:unknown){return this.models.accountOptions(req.user.id,provider,parse(modelOptionsSchema,body));}
  @Delete(':provider') logout(@Req() req:Request,@Param('provider') provider:string){return this.accounts.logout(req.user.id,provider);}
}
