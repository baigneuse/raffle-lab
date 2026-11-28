import { runEntryComparisonAsync } from './wave-entry-analysis.js';
import { ExperimentCancelledError } from './wave-experiments.js';
let active=null;
self.onmessage=async({data})=>{
  if(data.type==='cancel'){if(active&&(!data.id||data.id===active.id))active.cancelled=true;return;}
  if(data.type!=='comparison')return;
  if(active){self.postMessage({id:data.id,type:'error',error:'An entry-time comparison is already running.'});return;}
  const job={id:data.id??null,cancelled:false};active=job;
  try{
    const result=await runEntryComparisonAsync(data.config,data.options||{},{isCancelled:()=>job.cancelled,onProgress:progress=>self.postMessage({id:job.id,type:'progress',...progress})});
    self.postMessage(job.cancelled?{id:job.id,type:'cancelled'}:{id:job.id,type:'result',result});
  }catch(error){self.postMessage({id:job.id,type:error instanceof ExperimentCancelledError?'cancelled':'error',error:error.message});}
  finally{if(active===job)active=null;}
};
