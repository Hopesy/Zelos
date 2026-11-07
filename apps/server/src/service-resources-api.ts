import { BadRequestException, Body, Controller, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Request } from './auth.js';
import { ServiceResources } from './service-resources.js';

@Controller('api/service-resources')
export class ServiceResourcesController {
  constructor(@Inject(ServiceResources) private resources:ServiceResources){}
  @Get() list(@Req() req:Request){return this.resources.list(req.user.id);}
  @Post() capture(@Req() req:Request,@Body() body:unknown){return this.resources.capture(req.user.id,body);}
  @Patch(':name') enable(@Req() req:Request,@Param('name') name:string,@Body() body:unknown){
    const value=z.object({revision:z.number().int().positive(),enabled:z.boolean()}).strict().safeParse(body);
    if(!value.success)throw new BadRequestException('请提供资源配置版本和启用状态');
    return this.resources.enable(req.user.id,name,value.data.revision,value.data.enabled);
  }
}
