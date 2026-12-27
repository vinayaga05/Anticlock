import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { HttpJobApi } from './job-api.js';

test('job transport sends credentials only to the configured origin and rejects unsupported jobs', async () => {
  const token='a'.repeat(43); const calls: {url:string;auth:string | null}[]=[];
  const send=async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({url:String(url),auth:new Headers(init?.headers).get('authorization')});
    return Response.json({job:{id:randomUUID(),lease:randomUUID(),checkpoint:'not_started',target:{platform:'youtube',format:'video',account:'Knock',caption:'',title:'',visibility:null,madeForKids:false,scheduledAt:null,zone:null}}});
  };
  assert.throws(()=>new HttpJobApi('http://example.test',token,send as typeof fetch));
  const api=new HttpJobApi('https://api.example.test',token,send as typeof fetch);
  await assert.rejects(()=>api.claim(['youtube:video']));
  assert.deepEqual(calls,[{url:'https://api.example.test/v1/studio-browser-agent/jobs/claim',auth:'Bearer '+token}]);
});
