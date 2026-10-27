export type WorkbookCell={row:number;col:number;text:string;formula?:string;missingResult?:boolean;bold?:boolean;color?:string;background?:string;align?:'left'|'center'|'right'};
export type Merge={top:number;bottom:number;left:number;right:number};
export type WorkbookSheet={name:string;hidden:boolean;rows:number;columns:number[];heights:{row:number;height:number}[];merges:Merge[];cells:WorkbookCell[]};
export type OfficeWorkbook={sheets:WorkbookSheet[];truncated:boolean;notes:string[]};
export function columnName(column:number){let name='';for(let n=column;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;return name;}
export function offsets(sizes:number[]){const positions=[0];for(const size of sizes)positions.push(positions.at(-1)!+size);return positions;}
export function positionIndex(positions:number[],value:number){let lo=0,hi=positions.length-1;while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(positions[mid]!<=value)lo=mid;else hi=mid-1;}return Math.min(lo,positions.length-2);}
export function copyRange(cells:Map<string,WorkbookCell>,range:Merge){
  if((range.bottom-range.top+1)*(range.right-range.left+1)>100000)throw Error('选区过大，请缩小到 100,000 个单元格以内');
  return Array.from({length:range.bottom-range.top+1},(_,r)=>Array.from({length:range.right-range.left+1},(_,c)=>{
    const value=cells.get(`${range.top+r}:${range.left+c}`)?.text||'';
    return /[\t\n\r"]/.test(value)?'"'+value.replaceAll('"','""')+'"':value;
  }).join('\t')).join('\n');
}
