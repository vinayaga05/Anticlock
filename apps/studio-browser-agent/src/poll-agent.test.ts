import assert from 'node:assert/strict';
import test from 'node:test';
import { pollAgent } from './poll-agent.js';

test('temporary connection failures pause claims and do not end browser polling',async()=>{
  let iteration=0;const events:string[]=[];
  await pollAgent({stopped:()=>iteration>=3,wait:async()=>{iteration++;},
    heartbeat:async()=>{events.push(`heartbeat-${iteration}`);if(iteration===1) throw new Error('offline');},
    runJobs:async()=>{events.push(`jobs-${iteration}`);},connectionChanged:(online)=>events.push(online?'online':'offline')});
  assert.deepEqual(events,['heartbeat-0','online','jobs-0','heartbeat-1','offline','heartbeat-2','online','jobs-2']);
});

test('monitor mode keeps sending heartbeats without a job poller', async () => {
  let iteration = 0;
  const events: string[] = [];
  await pollAgent({
    stopped: () => iteration >= 3,
    wait: async () => { iteration++; },
    heartbeat: async () => {
      events.push(`heartbeat-${iteration}`);
      if (iteration === 1) throw new Error('offline');
    },
    connectionChanged: (online) => events.push(online ? 'online' : 'offline'),
  });
  assert.deepEqual(events, ['heartbeat-0', 'online', 'heartbeat-1', 'offline', 'heartbeat-2', 'online']);
});
