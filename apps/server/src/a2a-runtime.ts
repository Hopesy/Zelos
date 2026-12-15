import type {RequestObservation} from './model-observation.js';

// Counts are per service owner and reset on process restart. No prompt or credential data.
export class ServiceMetrics {
  readonly since = new Date().toISOString();
  private owners = new Map<string,ReturnType<typeof fresh>>();
  private get(owner:string){
    if(!this.owners.has(owner))this.owners.set(owner,fresh());
    return this.owners.get(owner)!;
  }
  begin(owner:string){
    const row=this.get(owner);
    row.inFlight++;row.requests++;
    return (result?:RequestObservation)=>{
      row.inFlight--;
      if(!result)return;
      row.finished++;
      row.durationMs+=result.timing.durationMs;
      row.cacheRead+=result.usage?.cacheRead??0;
      row.input+=result.usage?.input??0;
    };
  }
  retry(owner:string){this.get(owner).retries++;}
  snapshot(owner:string){
    const {durationMs,...row}=this.get(owner);
    return {...row,since:this.since,averageMs:row.finished?Math.round(durationMs/row.finished):null};
  }
}
const fresh=()=>({requests:0,finished:0,inFlight:0,retries:0,durationMs:0,cacheRead:0,input:0});
