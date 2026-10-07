import {Controller,Get,Post,Inject,Req,Param} from '@nestjs/common';
import {CodemodeOutputs} from './codemode-outputs.js';
import {TasksService} from './tasks.js';
@Controller('api/tasks/:taskId/codemode-outputs')
export class CodemodeOutputsController{
 constructor(@Inject(CodemodeOutputs) private outputs:CodemodeOutputs,@Inject(TasksService) private tasks:TasksService){}
 @Get() async list(@Req() req:any,@Param('taskId') taskId:string){const task=await this.tasks.get(req.user.id,taskId);return this.outputs.list({...task,owner_id:req.user.id});}
 @Post(':id/recover') async recover(@Req() req:any,@Param('taskId') taskId:string,@Param('id') id:string){const task=await this.tasks.get(req.user.id,taskId);return {output:await this.outputs.recover({...task,owner_id:req.user.id},id)};}
}
