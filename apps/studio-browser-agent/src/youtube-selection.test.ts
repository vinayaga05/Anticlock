import assert from 'node:assert/strict';
import test from 'node:test';
import { selectYouTubeTab } from './youtube-selection.js';

test('requires exactly one shared official tab on the reviewed channel',()=>{
  const id='UC1NUWDamUD4IWFKbxkwKyzA';
  const page=(value:string)=>({url:()=>value});
  const good=page(`https://studio.youtube.com/channel/${id}/videos`);
  assert.equal(selectYouTubeTab([good,page('https://youtube.com/'),page('https://evil.test/')],id),good);
  assert.equal(selectYouTubeTab([good,page(`https://studio.youtube.com/channel/${id}`)],id),null);
  assert.equal(selectYouTubeTab([page(`https://studio.youtube.com.evil.test/channel/${id}`)],id),null);
  assert.equal(selectYouTubeTab([page(`https://studio.youtube.com/channel/${id}extra`)],id),null);
  assert.equal(selectYouTubeTab([good],'not-a-channel'),null);
});
