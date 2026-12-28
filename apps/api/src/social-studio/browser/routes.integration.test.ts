import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';

const database=process.env.TEST_DATABASE_URL;
test('authenticated studio and device routes pair, queue, lease and finish a reviewed job', {skip:!database}, async()=>{
  process.env.DATABASE_URL=database;
  process.env.SOCIAL_STUDIO_ENABLED='true';
  process.env.SOCIAL_STUDIO_BROWSER_AGENT_ENABLED='true';
  process.env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED='true';
  process.env.SOCIAL_STUDIO_BROWSER_FACEBOOK_PHOTO_PERMISSION_VERIFIED='true';
  // The signer is exercised with disposable credentials; no storage request is sent.
  process.env.MEDIA_STORAGE='r2'; process.env.R2_ACCOUNT_ID='fixture';
  process.env.R2_ACCESS_KEY_ID='fixture'; process.env.R2_SECRET_ACCESS_KEY='fixture';
  process.env.R2_ENDPOINT='https://fixture.r2.cloudflarestorage.com';
  const [{sql},{signToken},{socialStudioRoutes},{studioBrowserAgentRoutes}] = await Promise.all([
    import('../../db/client.js'), import('../../lib/auth.js'), import('../../routes/social-studio.js'), import('../../routes/studio-browser-agent.js')]);
  const user=randomUUID(),business=randomUUID(),session=randomUUID(),draft=randomUUID(),asset=randomUUID();
  const app=new Hono(); app.route('/v1/social-studio',socialStudioRoutes); app.route('/v1/studio-browser-agent',studioBrowserAgentRoutes);
  const call=async(path:string,method:string,token?:string,body?:unknown)=>app.request(path,{method,
    headers:{...(token?{authorization:`Bearer ${token}`} : {}),...(body?{'content-type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  try {
    await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${user},${user},'Test')`;
    await sql`INSERT INTO mobile_auth_sessions(id,user_id,expires_at) VALUES (${session},${user},now()+interval '1 hour')`;
    await sql`INSERT INTO providers(id,mobile_user_id,name,status) VALUES (${business},${user},'Test','active')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES (${business},${user},'owner')`;
    await sql`INSERT INTO social_studio_drafts(business_id,id,version,content,created_by,updated_by) VALUES (${business},${draft},1,${JSON.stringify({title:'Test',text:'Test',plans:[]})}::jsonb,${user},${user})`;
    await sql`INSERT INTO social_studio_assets(id,business_id,uploaded_by,object_key,storage,checksum,mime,byte_size,width,height,ready)
      VALUES (${asset},${business},${user},${asset},'r2','test','image/jpeg',4,2,2,true)`;
    await sql`INSERT INTO social_studio_draft_assets(business_id,draft_id,asset_id,position) VALUES (${business},${draft},${asset},0)`;
    const token=await signToken({sub:user,sid:session,name:'Test',email:'',roles:[],kind:'mobile'});
    const base=`/v1/social-studio/businesses/${business}`;
    assert.equal((await call(base+'/browser-pairing','POST')).status,401);
    const pairing=await call(base+'/browser-pairing','POST',token); assert.equal(pairing.status,200);
    const {code}=await pairing.json() as {code:string};
    const paired=await call('/v1/studio-browser-agent/pair','POST',undefined,{code,name:'Test desktop'}); assert.equal(paired.status,200);
    const device=await paired.json() as {id:string;token:string};
    assert.equal((await call('/v1/studio-browser-agent/heartbeat','POST',device.token,{resumeExisting:true})).status,200);
    assert.equal((await call('/v1/studio-browser-agent/pair','POST',undefined,{code,name:'Reuse'})).status,401);
    const id=randomUUID(),input={id,draftId:draft,version:1,confirmed:true,target:{platform:'facebook',account:'Test Page',format:'photo',caption:'Test',title:'',visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
    const denied={...input,id:randomUUID(),target:{...input.target,platform:'instagram'}};
    assert.equal((await call(base+'/browser-jobs','POST',token,denied)).status,403);
    assert.equal((await call(base+'/browser-jobs','POST',token,input)).status,200);
    assert.equal((await call(base+'/browser-jobs','POST',token,input)).status,200);
    const claim=await call('/v1/studio-browser-agent/jobs/claim','POST',device.token,{supported:['facebook:photo']}); assert.equal(claim.status,200);
    const {job}=await claim.json() as {job:{id:string;lease:string}}; assert.equal(job.id,id);
    const media=await call('/v1/studio-browser-agent/jobs/media','POST',device.token,{id,lease:job.lease});
    assert.equal(media.status,200);
    const signed=await media.json() as {url:string;expiresInSeconds:number};
    assert.ok(new URL(signed.url).hostname.endsWith('.fixture.r2.cloudflarestorage.com'));
    assert.equal(new URL(signed.url).searchParams.get('X-Amz-Expires'),'60');
    assert.equal(signed.expiresInSeconds,60);
    process.env.SOCIAL_STUDIO_BROWSER_FACEBOOK_PHOTO_PERMISSION_VERIFIED='false';
    assert.equal((await call('/v1/studio-browser-agent/jobs/renew','POST',device.token,{id,lease:job.lease})).status,409);
    process.env.SOCIAL_STUDIO_BROWSER_FACEBOOK_PHOTO_PERMISSION_VERIFIED='true';
    for (const checkpoint of ['upload_started','submit_started']) {
      assert.equal((await call('/v1/studio-browser-agent/jobs/checkpoint','POST',device.token,{id,lease:job.lease,checkpoint})).status,200);
    }
    assert.equal((await call('/v1/studio-browser-agent/jobs/finish','POST',device.token,{id,lease:job.lease,state:'published',url:'https://www.facebook.com/test/post'})).status,200);
    const history=await call(base+'/browser-jobs','GET',token); assert.equal(history.status,200);
    const result=await history.json() as {jobs:Array<{id:string;state:string}>};
    assert.equal(result.jobs.find((row)=>row.id === id)?.state,'published');
    const retryId=randomUUID();
    assert.equal((await call(base+'/browser-jobs','POST',token,{...input,id:retryId})).status,200);
    const retryClaim=await call('/v1/studio-browser-agent/jobs/claim','POST',device.token,{supported:['facebook:photo']});
    const retryJob=(await retryClaim.json() as {job:{id:string;lease:string}}).job;assert.equal(retryJob.id,retryId);
    assert.equal((await call('/v1/studio-browser-agent/jobs/checkpoint','POST',device.token,{id:retryId,lease:retryJob.lease,checkpoint:'upload_started'})).status,200);
    assert.equal((await call('/v1/studio-browser-agent/jobs/finish','POST',device.token,{id:retryId,lease:retryJob.lease,state:'needs_verification'})).status,200);
    assert.equal((await call(base+`/browser-jobs/${retryId}/reconcile`,'POST',token,{
      reviewed:true,url:'https://www.facebook.com/photo/?fbid=123',
    })).status,409,'an upload checkpoint alone does not establish that this job submitted a post');
    assert.equal((await call(base+`/browser-jobs/${retryId}/resume`,'POST',undefined,{reviewed:true})).status,401);
    assert.equal((await call(base+`/browser-jobs/${retryId}/resume`,'POST',token,{reviewed:false})).status,400);
    assert.equal((await call('/v1/studio-browser-agent/heartbeat','POST',device.token)).status,200);
    assert.equal((await call(base+`/browser-jobs/${retryId}/resume`,'POST',token,{reviewed:true})).status,409,'an older agent cannot accept a resume');
    assert.equal((await call('/v1/studio-browser-agent/heartbeat','POST',device.token,{resumeExisting:true})).status,200);
    assert.equal((await call(base+`/browser-jobs/${retryId}/resume`,'POST',token,{reviewed:true})).status,200);
    const legacy=await call('/v1/studio-browser-agent/jobs/claim','POST',device.token,{supported:['facebook:photo']});
    assert.equal((await legacy.json() as {job:unknown}).job,null);
    const resumed=await call('/v1/studio-browser-agent/jobs/claim','POST',device.token,{supported:['facebook:photo'],resumeExisting:true});
    const resumedJob=(await resumed.json() as {job:{id:string;lease:string;checkpoint:string}}).job;
    assert.equal(resumedJob.id,retryId);assert.equal(resumedJob.checkpoint,'upload_started');
    assert.equal((await call('/v1/studio-browser-agent/jobs/checkpoint','POST',device.token,{id:retryId,lease:resumedJob.lease,checkpoint:'upload_started'})).status,409);
    assert.equal((await call('/v1/studio-browser-agent/jobs/checkpoint','POST',device.token,{id:retryId,lease:resumedJob.lease,checkpoint:'submit_started'})).status,200);
    assert.equal((await call(base+`/browser-jobs/${retryId}/resume`,'POST',token,{reviewed:true})).status,409);
    assert.equal((await call('/v1/studio-browser-agent/jobs/finish','POST',device.token,{id:retryId,lease:resumedJob.lease,state:'published',url:'https://www.facebook.com/photo/?fbid=123'})).status,200);
    const uncertainId = randomUUID();
    assert.equal((await call(base+'/browser-jobs','POST',token,{...input,id:uncertainId})).status,200);
    const uncertain = await call('/v1/studio-browser-agent/jobs/claim','POST',device.token,{supported:['facebook:photo']});
    const {job:uncertainJob} = (await uncertain.json()) as {job:{id:string;lease:string}};
    assert.equal(uncertainJob.id, uncertainId);
    for (const checkpoint of ['upload_started','submit_started']) {
      assert.equal((await call('/v1/studio-browser-agent/jobs/checkpoint','POST',device.token,{
        id:uncertainId,lease:uncertainJob.lease,checkpoint,
      })).status,200);
    }
    const evidence = {reviewed:true,url:'https://www.facebook.com/photo/?fbid=300&set=a.1'};
    const reconcile = base+`/browser-jobs/${uncertainId}/reconcile`;
    assert.equal((await call(reconcile,'POST',token,evidence)).status,409,'a leased job cannot be reconciled');
    assert.equal((await call('/v1/studio-browser-agent/jobs/finish','POST',device.token,{
      id:uncertainId,lease:uncertainJob.lease,state:'needs_verification',
    })).status,200);
    assert.equal((await call(reconcile,'POST',undefined,evidence)).status,401);
    assert.equal((await call(reconcile,'POST',token,{...evidence,reviewed:false})).status,400);
    assert.equal((await call(reconcile,'POST',token,{...evidence,url:'https://youtu.be/FR_OpF-AWbs'})).status,400);
    await sql`UPDATE provider_memberships SET role='content_creator' WHERE provider_id=${business} AND mobile_user_id=${user}`;
    assert.equal((await call(reconcile,'POST',token,evidence)).status,403);
    await sql`UPDATE provider_memberships SET role='owner' WHERE provider_id=${business} AND mobile_user_id=${user}`;
    const reconciled = await call(reconcile,'POST',token,evidence);
    assert.equal(reconciled.status,200);
    const expectedResult = {state:'published',publishedUrl:'https://www.facebook.com/photo/?fbid=300'};
    assert.deepEqual(await reconciled.json(),expectedResult);
    assert.deepEqual(await (await call(reconcile,'POST',token,evidence)).json(),expectedResult);
    assert.equal((await call(reconcile,'POST',token,{...evidence,url:'https://www.facebook.com/photo/?fbid=301'})).status,409);
    const audits = await sql`SELECT actor_id,metadata FROM audit_logs
      WHERE entity_id=${uncertainId} AND action='social_studio.browser_job_reconciled'`;
    assert.deepEqual(audits.map(row=>({actor:row.actor_id,metadata:row.metadata})),[{
      actor:user,metadata:{businessId:business,platform:'facebook',previousState:'needs_verification',publishedUrl:expectedResult.publishedUrl},
    }]);
    const processingId = randomUUID();
    await sql`INSERT INTO studio_browser_jobs(id,business_id,draft_id,draft_version,created_by,request_hash,target,snapshot,
      state,checkpoint,processing_video_id)
      SELECT ${processingId},business_id,draft_id,draft_version,created_by,request_hash,
        target || '{"platform":"youtube","format":"video","visibility":"private"}'::jsonb,snapshot,
        'processing','submit_started','vNuXzUpVot4'
      FROM studio_browser_jobs WHERE id=${uncertainId}`;
    const reconcileProcessing = base+`/browser-jobs/${processingId}/reconcile`;
    assert.equal((await call(reconcileProcessing,'POST',token,{
      reviewed:true,url:'https://youtu.be/FR_OpF-AWbs',
    })).status,409,'a known processing job can only accept its original video ID');
    const processingResult = await call(reconcileProcessing,'POST',token,{
      reviewed:true,url:'https://youtu.be/vNuXzUpVot4',
    });
    assert.equal(processingResult.status,200);
    assert.deepEqual(await processingResult.json(),{state:'published',publishedUrl:'https://www.youtube.com/watch?v=vNuXzUpVot4'});
    const claimAfterReconciliation = await call('/v1/studio-browser-agent/jobs/claim','POST',device.token,{supported:['facebook:photo']});
    assert.deepEqual(await claimAfterReconciliation.json(),{job:null});
    assert.equal((await call(base+'/browser-devices/'+device.id+'/unpair','POST',token)).status,200);
    assert.equal((await call('/v1/studio-browser-agent/heartbeat','POST',device.token)).status,403);
  } finally {
    await sql`DELETE FROM audit_logs WHERE actor_id=${user} AND action='social_studio.browser_job_reconciled'`;
    await sql`DELETE FROM providers WHERE id=${business}`;
    await sql`DELETE FROM social_studio_assets WHERE id=${asset}`;
    await sql`DELETE FROM mobile_users WHERE id=${user}`;
    await sql.end({timeout:5});
  }
});
