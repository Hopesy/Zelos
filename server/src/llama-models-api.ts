import {BadRequestException,Body,Controller,Delete,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {z} from 'zod';
import type {Request} from './auth.js';
import {LlamaModels} from './llama-models.js';
const parse=<T>(schema:z.ZodType<T>,body:unknown)=>{const value=schema.safeParse(body);if(!value.success)throw new BadRequestException('模型管理参数无效');return value.data;};
@Controller('api/llama')
export class LlamaModelsController{
 constructor(@Inject(LlamaModels) private llama:LlamaModels){}
 @Get() state(@Req() req:Request,@Query('refresh') refresh?:string){return this.llama.state(req.user.id,refresh==='true');}
 @Post('connection') connect(@Req() req:Request,@Body() body:unknown){return this.llama.connect(req.user.id,parse(z.object({url:z.string().max(2048),apiKey:z.string().max(8192).optional(),hfToken:z.string().max(8192).optional()}).strict(),body));}
 @Delete('connection') disconnect(@Req() req:Request){return this.llama.disconnect(req.user.id);}
 @Get('search') search(@Req() req:Request,@Query('q') q:string){return this.llama.search(req.user.id,parse(z.string().min(1).max(200),q));}
 @Get('repository') details(@Req() req:Request,@Query('id') id:string){return this.llama.details(req.user.id,parse(z.string().max(200).regex(/^[\w.-]+\/[\w.-]+$/),id));}
 @Post('operations') start(@Req() req:Request,@Body() body:unknown){return this.llama.start(req.user.id,parse(z.object({action:z.enum(['load','unload','download']),model:z.string().min(1).max(300).regex(/^[^\s\x00-\x1f]+$/),replace:z.boolean().optional(),gatedAccepted:z.boolean().optional(),idempotencyKey:z.uuid()}).strict(),body));}
 @Delete('operations/:id') cancel(@Req() req:Request,@Param('id') id:string){return this.llama.cancel(req.user.id,id);}
}
