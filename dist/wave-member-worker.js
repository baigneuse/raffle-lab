import { runMemberComparisonAsync, runMemberSensitivityAsync } from './wave-member-analysis.js';
import { ExperimentCancelledError } from './wave-experiments.js';
let active = null;
self.onmessage = async ({ data }) => {
  if (data.type === 'cancel') { if (active && (!data.id || active.id === data.id)) active.cancelled = true; return; }
  if (!['comparison','sensitivity'].includes(data.type)) return;
  if (active) { self.postMessage({id:data.id,type:'error',error:'A member experiment is already running.'}); return; }
  const job={id:data.id ?? null,cancelled:false}; active=job;
  try {
    const run=data.type === 'sensitivity' ? runMemberSensitivityAsync : runMemberComparisonAsync;
    const result=await run(data.config,data.options ?? {},{isCancelled:()=>job.cancelled,onProgress:p=>self.postMessage({id:job.id,type:'progress',...p})});
    self.postMessage(job.cancelled ? {id:job.id,type:'cancelled'} : {id:job.id,type:'result',result});
  } catch(error) {
    self.postMessage({id:job.id,type:error instanceof ExperimentCancelledError ? 'cancelled':'error',error:error.message});
  } finally { if(active === job) active=null; }
};
