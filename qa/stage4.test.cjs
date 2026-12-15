// No recordings or stored scores. Set KPOP_MOTION to test with an actual Stage4 export.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.window=global;
require('../vendor/stage4.js');
require('../motion.js');
require('../compare.js');
require('../api.js');
const M=KpopMotion, compare=KpopCompare.compare;
const file=process.env.KPOP_MOTION;
const run=(title,fn)=>test(title,{skip:!file && 'Set KPOP_MOTION to a motion recording'},fn);
const real=()=>M.parse(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')));

run('partial reconstruction evidence survives the component parser and rejects invalid tags',()=>{
  const raw=JSON.parse(fs.readFileSync(file,'utf8'));
  const i=raw.frames.findIndex(f=>f.valid!==false);
  raw.frames[i].joint_evidence={left_ankle:'inferred',right_ankle:'supported_2d'};
  raw.frames[i].inferred_joints=['left_ankle'];
  const parsed=M.parse(raw);
  assert.deepEqual(parsed.frames[i].inferred_joints,['left_ankle']);
  assert.equal(parsed.frames[i].joint_evidence.right_ankle,'supported_2d');
  raw.frames[i].inferred_joints=['right_ankle'];
  assert.throws(()=>M.parse(raw),/inferred_joints/);
});

test('local player contains all runtime components',()=>{
  assert.equal(typeof KpopStageRuntime.DanceStage3D,'function');
  for(const item of ['pose_landmarker_lite.task','vision_bundle.mjs','wasm/vision_wasm_internal.wasm','wasm/vision_wasm_nosimd_internal.wasm']) {
    assert.ok(fs.statSync(path.join(__dirname,'../docs/vendor/vision',item)).size>10000);
  }
});
test('the UI uses real input and valid element IDs',()=>{
  const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  const html=read('index.html');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const [,id] of (read('app.js')+read('upload.js')).matchAll(/\$\('([^']+)'\)/g)) {
    assert.ok(ids.includes(id)||['playhead','tracking-head'].includes(id),id);
  }
  assert.doesNotMatch(html,/<video[^>]+src=|<source\b/);
  for(const [,f] of html.matchAll(/<script src="([^"]+)"/g)) assert.ok(read(f).length>0);
});
test('invalid and empty inputs do not yield a result',()=>{
  assert.throws(()=>M.parse({frames:[]}));
  assert.throws(()=>KpopAPI.validate({duration_ms:1000},'http://localhost'));
  assert.throws(()=>KpopAPI.baseURL('file:///'));
});
run('real recording compared against itself, with missing frames excluded',()=>{
  const t=real();
  const r=compare(t,t);
  assert.equal(r.metrics.scores.total,100);
  assert.equal(r.metrics.mirrored,false);
  assert.equal(r.report.cards.length,0);
  assert.deepEqual(r.alignment.at(-1),[r.duration_ms,r.duration_ms]);
  assert.equal(t.metadata?.source_video,undefined);
  for(const [ms,error] of r.metrics.curve) {
    if(M.at(t,ms/1000).valid===false) assert.equal(error,null);
    else if(error!==null) assert.equal(error,0);
  }
  assert.throws(()=>M.checkDuration(t,t.duration+5));
});
run('translation and body scaling leave scores unchanged',()=>{
  const t=real(),u=real();
  for(const f of u.frames) for(const p of Object.values(f.joints_3d)) {
    for(let i=0;i<3;i++) p[i]=1.17*p[i]+(i+1)*.4;
  }
  assert.equal(compare(t,u).metrics.scores.total,100);
});
run('both horizontal reflection conventions are recognized on an asymmetric clip',()=>{
  for(const swap of [true,false]) {
    const t=real(),u=real();
    if(u.metadata) delete u.metadata.unmirror_applied;
    for(const f of u.frames) f.joints_3d=Object.fromEntries(Object.entries(f.joints_3d).map(([k,[x,y,z]])=>[
      swap?k.replace(/^(left|right)_/,m=>m==='left_'?'right_':'left_'):k,[-x,y,z]]));
    const r=compare(t,u);
    assert.equal(r.metrics.mirrored,true);
    assert.equal(r.metrics.swapped,swap);
    assert.equal(r.metrics.scores.total,100);
  }
});
run('delaying a recording lowers rhythm and generates monotone time mapping',()=>{
  const t=real(),u=real();
  const delay=Math.round(t.fps*.25);
  u.frames=t.frames.map((f,i)=>({...t.frames[Math.max(0,i-delay)],timestamp:f.timestamp,frame_idx:f.frame_idx}));
  const r=compare(t,u);
  assert.ok(r.metrics.scores.rhythm<95);
  assert.ok(r.report.cards.length && r.report.cards.length<=5);
  assert.ok(r.alignment.some(([a,b])=>a-b>130));
  for(let i=1;i<r.alignment.length;i++){
    assert.ok(r.alignment[i][0]>r.alignment[i-1][0]);
    assert.ok(r.alignment[i][1]>=r.alignment[i-1][1]);
  }
  for(const i of r.metrics.intervals) {
    assert.ok(i.start_ms<=i.peak_ms && i.peak_ms<i.end_ms && i.end_ms<=r.duration_ms);
    assert.ok(r.report.cards.some(c=>c.interval_id===i.id));
  }
});
run('one usable frame or broken chronology cannot produce a score',()=>{
  const t=real(),u=real();
  for(const f of u.frames.slice(1)) { f.valid=false;f.joints_3d={}; }
  assert.throws(()=>compare(t,u));
  t.frames[1].timestamp=t.frames[0].timestamp;
  assert.throws(()=>M.parse(t));
});

test('pair preferences cannot redirect a single video to another model', async () => {
  for (const pair of ['sam3d','team']) {
    assert.equal(KpopAPI.routeInput('extract', pair, ''), 'configure');
    assert.equal(KpopAPI.routeInput('extract', pair, 'http://localhost'), 'sam3d');
    assert.equal(KpopAPI.routeInput('files', pair, ''), 'files');
    assert.equal(KpopAPI.routeInput('pair', pair, 'http://localhost'), pair);
  }
  assert.equal(KpopAPI.routeInput('pair', 'sam3d', ''), 'configure');
  assert.throws(()=>KpopAPI.routeInput('pair','browser',''), /未选择有效/);
  assert.equal(KpopAPI.routeInput('extract', 'browser', ''), 'configure');
  assert.throws(()=>KpopAPI.checkEngine({metadata:{engine:'MediaPipe'}}), /其他提取模型/);
  KpopAPI.checkEngine({metadata:{engine:'SAM 3D Body'}});
  KpopAPI.checkEngine({metadata:{}});
  require('../extract.js');
  const signal = AbortSignal.abort();
  await assert.rejects(KpopExtract.run([new Blob()],signal), /有效的舞蹈视频/);
  const video = new Blob(['cancel before decode']);
  await assert.rejects(KpopExtract.run([video],signal), /已停止分析/);
  await assert.rejects(KpopExtract.run([video,video],signal), /已停止分析/);
  await assert.rejects(KpopExtract.run([video,video,video],signal), /有效的舞蹈视频/);
});

run('single dancer preserves Stage4 coordinates, timing, identity and every gap', () => {
  const source = JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const data = M.parse(structuredClone(source));
  const session = M.session({data, url:'blob:normalized'}, null);
  assert.equal(session.single,true);
  assert.equal(session.motion.reference,null);
  const track = M.fromTrack(session.motion.user);
  assert.equal(track, data);
  assert.equal(track.fps,source.fps);
  assert.equal(track.frames.length,source.frames.length);
  for (const [i, f] of source.frames.entries()) {
    const p = M.at(track,f.timestamp);
    assert.equal(p.frame_idx,f.frame_idx);
    assert.equal(p.timestamp,f.timestamp);
    assert.equal(p.valid,f.valid);
    assert.equal(p.invalid_reason ?? null, f.invalid_reason ?? null);
    assert.deepEqual(p.joints_3d,f.joints_3d);
    if (p.valid === false) assert.deepEqual(p.joints_3d,{});
    if (i) assert.equal(M.at(track,(source.frames[i-1].timestamp+f.timestamp)/2), track.frames[i-1]);
  }
  assert.equal(M.spans(track).reduce((n,s)=>n+s.count,0),source.frames.length);
});

const video = process.env.KPOP_VIDEO;
test('motion-jobs contract returns the normalized video and its original motion without rerunning inference',
  {skip:!(video && file) && 'Set KPOP_VIDEO and KPOP_MOTION to a matching recording'}, async t => {
    // Only the HTTP transport is stubbed. The recording and all poses come from external files.
    const input = new File([fs.readFileSync(video)],path.basename(video),{type:'video/mp4'});
    const data = real();
    const base = 'http://localhost';
    const valid = data.frames.filter(f=>f.valid!==false).length;
    const result = {
      normalized_video_url:'/outputs/normalized.mp4', motion_url:'outputs/stage4_motion.json',
      frame_count:data.frames.length, valid_frame_count:valid,
      missing_frame_count:data.frames.length-valid, fps:data.fps,
      duration_seconds:data.duration+1/data.fps
    };
    let state = ['queued','running','succeeded'];
    const job_id = 'test-contract';
    t.mock.method(globalThis,'fetch',async (url, options) => {
      assert.ok(options.signal);
      switch (url) {
        case base+'/api/motion-jobs':
          assert.equal(options.method,'POST');
          assert.deepEqual([...options.body.keys()],['video']);
          assert.equal(options.body.get('video').size,input.size);
          return Response.json({job_id,status:'queued'},{status:202});
        case base+'/api/motion-jobs/'+job_id:
          return Response.json({job_id,status:state.shift(),result});
        case base+'/outputs/stage4_motion.json':
          return new Response(fs.readFileSync(file));
        default: throw Error('Unexpected request '+url);
      }
    });
    const post = () => KpopAPI.extract(base,input,new AbortController().signal,()=>{});
    const session = await KpopAPI.extractClips(base,[input],new AbortController().signal,()=>{});
    assert.equal(state.length,0);
    assert.equal(session.user_url,base+result.normalized_video_url);
    assert.equal(session.motion.reference,null);
    assert.deepEqual(session.motion.user.frames,data.frames);
    state = ['succeeded','succeeded'];
    const pair = await KpopAPI.extractClips(base,[input,input],new AbortController().signal,()=>{});
    assert.equal(pair.single,false);
    assert.deepEqual(pair.motion.reference.frames,data.frames);
    assert.deepEqual(pair.motion.user.frames,data.frames);
    assert.equal(pair.alignment,undefined);
    assert.equal(pair.metrics,undefined);
    state = ['succeeded'];
    result.frame_count++;
    await assert.rejects(post(),/统计与动作文件不一致/);
    state = ['failed'];
    await assert.rejects(post(),/动作提取失败/);
    state = ['queued'];
    const abort = new AbortController();
    await assert.rejects(KpopAPI.extract(base,input,abort.signal,msg=>{
      if(msg.includes('排队'))abort.abort();
    }),{name:'AbortError'});
    assert.equal(state.length,0);
  });

test('local app accepts video-only practice and retired Pages directs users to V2', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');
  for (const file of ['index.html']) {
    const html = read(file);
    const panel = html.split('id="extract-input"')[1].split('</div>')[0];
    assert.equal((panel.match(/type="file"/g) || []).length, 1);
    assert.match(panel, /id="solo-file" accept="video/);
    assert.doesNotMatch(panel, /json|multiple/i);
    assert.match(html, /id="open-solo" class="primary"/);
  }
  const page = read('docs/index.html');
  assert.equal(page, read('pages/template.html'));
  assert.match(page, /2\.0\.0-local/);
  assert.match(page, /a514ba65ec3add50c8ddd5c2be3424b53399497b/);
  assert.doesNotMatch(page, /<script|type="file"|\/api\/motion-jobs/);
  for (const file of ['docs/index.html','app.js','index.html','pages/viewer.js','upload.js']) {
    assert.doesNotMatch(read(file), /KpopExtract|KpopCompare|KpopFallbackStage|pose_landmarker_lite|vision_bundle|src="(?:extract|compare|keyframe)\.js"/, file);
  }
  assert.match(read('stage-adapter.js'), /normalizeBodyScale: false/);
  assert.match(read('stage-adapter.js'), /follow: false/);
});

test('without SAM3D offer import, never auto-upload video or switch to local estimation', () => {
  const vm = require('node:vm');
  const fields = Object.create(null);
  const byId = id => fields[id] ??= {id, files:[], closest:()=>({classList:{toggle(){}}})};
  const solo = byId('solo-file'), submit = byId('submit-task');
  let starts = 0;
  submit.click = () => {starts++;};
  const tabs = ['extract','pair','files'].map(input => ({dataset:{input}, setAttribute(){}}));
  const document = {getElementById:byId, querySelectorAll:q=>q==='[data-input]' ? tabs : [solo]};
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../upload.js'),'utf8'), {
    window, document, location:{protocol:'https:'}
  });
  let base = '';
  const picker = window.KpopUpload(input => ({
    source: KpopAPI.routeInput(input, 'sam3d', base), base
  }), () => {});
  byId('upload-dialog').open = true;
  picker.select('extract');
  assert.equal(submit.hidden, false);
  assert.equal(submit.textContent, '重新检测');
  assert.equal(byId('solo-picker').hidden, true);
  assert.equal(byId('open-results').hidden, false);
  byId('open-results').onclick();
  assert.equal(picker.source, 'files');
  picker.select('extract');
  assert.ok(byId('pair-input').hidden && byId('files-input').hidden);
  assert.equal(byId('extract-input').hidden, false);
  // A delayed health response cannot change the selected processing route.
  base = 'https://team.example';
  solo.files = [{name:'practice.mp4'}];
  solo.onchange();
  assert.equal(starts, 0);
  assert.equal(picker.source, 'configure');
  assert.equal(picker.base, '');
  assert.equal(submit.hidden, false);
  picker.select('extract');
  solo.onchange();
  assert.equal(picker.source, 'sam3d');
  assert.equal(byId('solo-picker').hidden, false);
  assert.equal(byId('open-results').hidden, true);
  assert.equal(picker.base, base);
  assert.equal(starts, 0);
  assert.match(submit.textContent,/重新上传/);
  let nativeSelections=0;
  solo.click=()=>{nativeSelections++};
  picker.quickStart();
  assert.equal(nativeSelections,1);
  solo.onchange({isTrusted:true});
  assert.equal(starts,1);
  submit.disabled=true;
  solo.onchange({isTrusted:true});
  submit.disabled=false;
  assert.equal(starts,1);
  base='https://changed.example';
  solo.onchange({isTrusted:true});
  assert.equal(starts,1);
  picker.select('files');
  picker.quickStart();
  solo.onchange({isTrusted:true});
  assert.equal(nativeSelections,1);
  assert.equal(starts,1);
  assert.equal(picker.source, 'files');
  assert.ok(byId('extract-input').hidden);
  assert.equal(byId('files-input').hidden, false);
});

test('subject acquisition prefers a prominent central dancer, preserves off-centre solos', () => {
  const {preferCenter, follows} = require('../extract.js');
  const side = {x:.79, y:.39, size:.20}, lead = {x:.51, y:.36, size:.25};
  const aspect = .62;
  assert.equal(preferCenter(side, lead, aspect), true);
  assert.equal(preferCenter(side, null, aspect), false);
  assert.equal(preferCenter(side, {...lead,size:.12}, aspect), false);
  assert.equal(preferCenter({...side,x:.66}, {...lead,x:.6}, aspect), false);
  assert.equal(preferCenter(null, lead, aspect), true);
  assert.equal(follows(null, side, aspect, 0), true);
  assert.equal(follows(lead, side, aspect, 0), false);
  assert.equal(follows(lead, null, aspect, 1), false);
  assert.equal(follows(lead, {...lead, x:.55}, aspect, 2), true);
  assert.equal(follows(lead, {...lead, size:.48}, aspect, 0), false);
  assert.equal(follows(lead, {...lead, x:.63}, 16/9, 0), false);
});

test('a cropped leg or an unverified position cannot produce a rendered pose or fill a gap', () => {
  const {readPose, makeTrack, follows, preferCenter} = require('../extract.js');
  const landmarks = Array.from({length:33}, (_, i) => ({
    x: .5 + (i%2 ? .04 : -.04), y: .1 + i/40, visibility: .92
  }));
  const result = {
    landmarks:[landmarks],
    worldLandmarks:[landmarks.map(({x,y})=>({x:x-.5, y, z:0}))]
  };
  const seen = readPose(result, .62);
  assert.ok(seen.pose && seen.image);
  assert.equal(readPose({}, .62), null);
  landmarks[27].y = 1.01;
  const cropped = readPose(result, .62);
  assert.equal(cropped.invalid_reason, 'legs_occluded_or_truncated');
  assert.equal(preferCenter(seen, cropped, .62), false);
  assert.equal(follows(seen, cropped, .62, 1), false);
  landmarks[27].y = .85;
  landmarks[27].visibility = landmarks[28].visibility = .4;
  assert.deepEqual(readPose(result,.62), cropped);
  const samples = [seen, cropped, null, {invalid_reason:'motion_jump'}, seen];
  const track = makeTrack(samples, 15);
  assert.deepEqual(track.frames.map(f=>f.valid), [true,false,false,false,true]);
  assert.equal(track.frames[1].invalid_reason, cropped.invalid_reason);
  assert.equal(track.frames[3].invalid_reason, 'motion_jump');
  assert.deepEqual(track.frames[3].joints_3d, {});
  assert.equal(track.frames[4].timestamp, 4/15);
  assert.deepEqual(track.metadata.image_landmarks, [seen.image,null,null,null,seen.image]);
  assert.throws(()=>makeTrack([cropped, null, seen],15), /没有足够的全身动作/);
});

test('the SAM3D connector accepts the handoff with or without optional health and rejects a disabled service', async t => {
  const signal = new AbortController().signal;
  let reply = {status:'ok',mode:'sam3d',motion_jobs:true};
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(url,'https://team.example/api/health');
    assert.equal(options.signal,signal);
    return reply ? Response.json(reply) : new Response('',{status:404});
  });
  const check = () => KpopAPI.sam3dHealth('https://team.example',signal);
  assert.equal(await check(), true);
  reply = {status:'ok',mode:'browser',motion_jobs:false};
  await assert.rejects(check(), /未启用 SAM3D/);
  reply = null;
  assert.equal(await check(), false);
  await assert.rejects(KpopAPI.extractClips('',[new Blob(['video'])],signal,()=>{}), /请连接 SAM3D/);
});

test('an incompatible extraction service stops before any other model can run', async t => {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url, options)=>{
    calls.push(url);
    return Response.json({job_id:'wrong-model',mode:'mediapipe',status:'queued'});
  });
  await assert.rejects(KpopAPI.extractClips('https://team.example',[new Blob(['video'])],
    new AbortController().signal,()=>{}),/没有启用 SAM3D/);
  assert.deepEqual(calls, ['https://team.example/api/motion-jobs']);
});

test('Pages uses only the published SAM3D root and never uploads during discovery', async t => {
  const calls=[];
  let service='',health={status:'ok', mode:'sam3d',motion_jobs:true};
  const window={},ctx={
    window, URL,
    location:{protocol:'https:',hostname:'xirui1208.github.io',origin:'https://xirui1208.github.io',
      search:'?service=https://untrusted.example',hash:'#https://untrusted.example'},
    fetch:async (url,opts)=>{
      assert.ok(!opts.method || opts.method==='GET');
      assert.equal(opts.body,undefined);
      calls.push(url);
      if(url==='sam3d.json') {
        assert.equal(opts.mode,'same-origin');
        assert.equal(opts.redirect,'error');
        return Response.json({service});
      }
      assert.equal(url,'https://team.example/api/health');
      return Response.json(health);
    }
  };
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../api.js'),'utf8'), ctx);
  const check=()=>window.KpopAPI.defaultSAM3D('sam3d.json',new AbortController().signal);
  assert.equal(await check(),null);
  assert.deepEqual(calls,['sam3d.json']);
  service='http://wrong.example';
  await assert.rejects(check(),/HTTPS/);
  service='https://team.example/';
  assert.equal((await check()).base,'https://team.example');
  health={status:'ok',mode:'other'};
  await assert.rejects(check(),/未启用/);
});
test('the local frontend discovers the original worker without any address entry', async () => {
  const window={},ctx={window, URL,location:{protocol:'http:',hostname:'localhost',origin:'http://localhost:8064'},
    fetch:async url=>{
      assert.equal(url,'/api/health');
      return Response.json({service:'kpop',status:'ok',mode:'sam3d',motion_jobs:true});
    }
  };
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../api.js'),'utf8'),ctx);
  const result=await window.KpopAPI.defaultSAM3D('docs/sam3d.json',new AbortController().signal);
  assert.equal(result.base,ctx.location.origin);
  assert.equal(result.checked,true);
});
