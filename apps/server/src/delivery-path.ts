import {z} from 'zod';

export const deliveryPath=z.string().min(1).max(220).transform(path=>path.replaceAll('\\','/')).refine(path=>
  !path.split('/').some(part=>!part||part==='.'||part==='..'||/[:\x00-\x1f]/.test(part)),'成果路径必须位于子任务目录内');
