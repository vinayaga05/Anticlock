/** A temporary API failure must pause jobs without closing the browser draft. */
export async function pollAgent(input:{
  heartbeat:()=>Promise<void>; runJobs?:()=>Promise<void>; wait:()=>Promise<void>;
  stopped:()=>boolean; connectionChanged:(online:boolean)=>void;
}) {
  let last:boolean | null=null;
  while (!input.stopped()) {
    try {
      await input.heartbeat();
      if (input.stopped()) break;
      if (last!==true) input.connectionChanged(true);
      last=true;
      await input.runJobs?.();
    } catch {
      if (last!==false) input.connectionChanged(false);
      last=false;
    }
    if (!input.stopped()) await input.wait();
  }
}
