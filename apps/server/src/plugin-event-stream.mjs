// Transport-neutral counterpart of Pi's async event stream. The final result
// and incremental consumer share one provider request.
export function pluginEventStream(start) {
 const queue=[],waiters=[];let ended=false,failure,value,finish;
 const done=new Promise(resolve=>{finish=resolve;});
 const wake=()=>{while(waiters.length)waiters.shift()();};
 Promise.resolve().then(()=>start(event=>{queue.push(event);wake();})).then(result=>{value=result;ended=true;finish();wake();},error=>{failure=error;ended=true;finish();wake();});
 return {async *[Symbol.asyncIterator](){while(!ended||queue.length){if(queue.length)yield queue.shift();else await new Promise(resolve=>waiters.push(resolve));}if(failure)throw failure;},async result(){await done;if(failure)throw failure;return value;}};
}
