import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadLocalEnv,parseEnvText} from '../launch/env.mjs';
import {
  DEFAULT_GEMINI_MODEL,
  GeminiProviderError,
  buildGeminiStoryJsonSchema,
  checkGemini,
  generateStoryDraft,
  importStory,
  requestSchema,
  validateGeneratedStory,
  writeStoryGemini,
} from '../src/story.ts';
import type {GeminiCallParams,GeminiCallResponse,GeminiTransport} from '../src/story.ts';
import {tomorrow} from '../src/examples.ts';
import type {Story} from '../src/schema.ts';

function makeValidStory(overrides:Partial<Story>={}):Story{
  return {
    title:'Chiếc thang máy tầng bảy',
    language:'vi',
    genre:'Mystery',
    style:'cinematic',
    subtitleStyle:'cinematic',
    voice:'narrator',
    premise:'Minh bước vào thang máy đêm nhưng bảng nút luôn tự sáng ở tầng 7 dù tòa nhà chỉ có 6 tầng.',
    goal:'Minh muốn tìm ra ai đang gọi thang máy mỗi nửa đêm để lấy lại chiếc chìa khóa bị mất.',
    mystery:'Vì sao camera hành lang ghi lại chính Minh đã bấm nút tầng 7 từ mười phút trước?',
    alternateTitles:['Tầng 7 không tồn tại','Nút bấm nửa đêm'],
    twists:[
      {
        scene:'scene-4',
        belief:'Minh tưởng có người lạ trốn trên sân thượng điều khiển thang máy.',
        truth:'Camera an ninh cho thấy không hề có ai khác, chính tay Minh đã gọi thang máy.',
        clueScenes:['scene-1','scene-2'],
        cause:'Minh bị mộng du từ sau đêm mất chìa khóa nên quên sạch hành động trước đó.',
      },
      {
        scene:'scene-6',
        belief:'Minh nghĩ mình chỉ mộng du vô hại.',
        truth:'Tầng 7 là phòng kỹ thuật bí mật nơi Minh tự giấu chiếc hộp bằng chứng để bảo vệ em gái.',
        clueScenes:['scene-2','scene-3','scene-5'],
        cause:'Cài hẹn giờ trên điện thoại khiến Minh tự dẫn mình quay lại kiểm tra hộp khóa đúng nửa đêm.',
      },
    ],
    scenes:[
      {
        id:'scene-1',
        seconds:7,
        location:'elevator',
        actors:[{id:'student',x:250,action:'hold-phone',expression:'surprised',facing:'right',speed:1,intensity:1,seconds:4,delay:0}],
        props:[{id:'phone',x:340,y:470,label:'00:00'}],
        shot:'close',
        move:'dolly-in',
        light:'flicker',
        weather:'clear',
        narration:'Đúng nửa đêm, nút tầng 7 tự sáng dù chung cư này chỉ có 6 tầng.',
        dialogue:[],
        sounds:['elevator','ping'],
        music:'tense',
        transition:'cut',
        beat:'hook',
        visual:'Ánh đèn thang máy nhấp nháy chiếu lên nút số 7 đang phát sáng.',
      },
      {
        id:'scene-2',
        seconds:7.5,
        location:'hallway',
        actors:[{id:'student',x:220,action:'walk',expression:'doubt',facing:'right',speed:1,intensity:1,seconds:4,delay:0}],
        props:[{id:'key',x:360,y:510,label:'K-07'}],
        shot:'medium',
        move:'track',
        light:'night',
        weather:'clear',
        narration:'Trên sàn hành lang rơi lại chiếc móc khóa khắc chữ K-07.',
        dialogue:[{speaker:'student',text:'Chìa khóa của mình sao lại ở đây?'}],
        sounds:['step'],
        music:'tense',
        transition:'cut',
        beat:'setup',
        visual:'Hành lang tối dài, chiếc móc khóa phản sáng dưới nền gạch.',
      },
      {
        id:'scene-3',
        seconds:7.5,
        location:'security',
        actors:[{id:'student',x:190,action:'look-right',expression:'tense',facing:'right',speed:1,intensity:1,seconds:4,delay:0}],
        props:[{id:'computer',x:370,y:480,label:'CAM-04'}],
        shot:'over-shoulder',
        move:'slow-zoom',
        light:'neon',
        weather:'clear',
        narration:'Minh lẻn vào phòng giám sát tua lại đoạn băng mười phút trước.',
        dialogue:[],
        sounds:['room'],
        music:'tense',
        transition:'cut',
        beat:'escalation',
        visual:'Màn hình giám sát xanh lạnh phản chiếu ánh mắt căng thẳng của Minh.',
      },
      {
        id:'scene-4',
        seconds:8,
        location:'security',
        actors:[{id:'student',x:240,action:'step-back',expression:'alarm',facing:'right',speed:1,intensity:1.2,seconds:4,delay:0}],
        props:[{id:'tv',x:380,y:460,label:'23:50'}],
        shot:'extreme',
        move:'shake',
        light:'flicker',
        weather:'clear',
        narration:'Trên màn hình không có bóng người lạ nào, chỉ có chính Minh đang tự bấm tầng 7.',
        dialogue:[{speaker:'student',text:'Không thể nào, lúc đó mình còn đang ngủ!'}],
        sounds:['impact','heart'],
        music:'tense',
        transition:'flash',
        beat:'reveal',
        visual:'Cận cảnh màn hình ghi hình Minh đứng một mình trước cửa thang máy.',
      },
      {
        id:'scene-5',
        seconds:7.5,
        location:'stairs',
        actors:[{id:'student',x:260,action:'open-door',expression:'tense',facing:'right',speed:1,intensity:1,seconds:4,delay:0}],
        props:[{id:'door',x:370,y:490,label:'KỸ THUẬT'},{id:'box',x:140,y:520}],
        shot:'wide',
        move:'reveal',
        light:'night',
        weather:'fog',
        narration:'Lần theo ký hiệu K-07, Minh mở cánh cửa phòng kỹ thuật phía trên tầng 6.',
        dialogue:[],
        sounds:['door','wind'],
        music:'tense',
        transition:'cut',
        beat:'escalation',
        visual:'Cánh cửa sắt hé mở để lộ chiếc hộp khóa gọn trong góc tối.',
      },
      {
        id:'scene-6',
        seconds:7.5,
        location:'rooftop',
        actors:[{id:'student',x:260,action:'read-message',expression:'sad',facing:'right',speed:1,intensity:1,seconds:4,delay:0}],
        props:[{id:'phone',x:345,y:475,label:'NHẮC 00:00'}],
        shot:'close',
        move:'dolly-out',
        light:'phone',
        weather:'rain',
        narration:'Tin nhắn hẹn giờ hiện lên: đừng quên nơi anh giấu bằng chứng bảo vệ em.',
        dialogue:[],
        sounds:['rain','ping'],
        music:'soft',
        transition:'fade',
        beat:'ending',
        visual:'Mưa rơi trên sân thượng, ánh màn hình điện thoại soi rõ gương mặt Minh.',
      },
    ],
    ...overrides,
  };
}

const baseRequest=requestSchema.parse({
  mode:'prompt',
  idea:'Một sinh viên thấy thang máy luôn dừng ở tầng 7 dù tòa nhà chỉ có 6 tầng.',
  language:'vi',
  genre:'Mystery',
  style:'cinematic',
  seconds:45,
});

test('1. buildGeminiStoryJsonSchema sinh JSON Schema chuẩn từ storySchema và bỏ meta-keyword thừa',()=>{
  const schema=buildGeminiStoryJsonSchema();
  assert.equal(schema.type,'object');
  assert.equal('$schema' in schema,false);
  assert.equal('additionalProperties' in schema,false);
  const props=schema.properties as Record<string,unknown>;
  assert.ok(props.title);
  assert.ok(props.twists);
  assert.ok(props.scenes);
});

test('1. tạo kịch bản hợp lệ từ phản hồi Gemini mocked và lưu token thực tế',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-gemini-valid-'));
  try{
    const story=makeValidStory();
    let calls=0;
    const transport:GeminiTransport=async(params:GeminiCallParams):Promise<GeminiCallResponse>=>{
      calls++;
      assert.equal(params.model,DEFAULT_GEMINI_MODEL);
      assert.ok(params.responseSchema);
      return {
        text:JSON.stringify(story),
        usage:{inputTokens:820,outputTokens:1140,totalTokens:1960},
        api:'interactions',
      };
    };
    const result=await generateStoryDraft(baseRequest,{
      apiKey:'test-key-not-real',
      cacheDir:dir,
      variation:'test-valid',
      transport,
    });
    assert.equal(calls,1);
    assert.equal(result.cached,false);
    assert.equal(result.attempts,1);
    assert.equal(result.story.title,story.title);
    assert.equal(result.story.twists.length,2);
    assert.equal(result.usage?.totalTokens,1960);
    assert.equal(result.quality.hookStrength,80);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('2. xử lý JSON không hợp lệ và giới hạn tự sửa tối đa 1 lần',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-gemini-invalid-json-'));
  try{
    let repairCalls=0;
    const repairSuccess:GeminiTransport=async()=>{
      repairCalls++;
      if(repairCalls===1)return {text:'{invalid json here'};
      return {text:JSON.stringify(makeValidStory()),usage:{inputTokens:500,outputTokens:600,totalTokens:1100}};
    };
    const recovered=await writeStoryGemini(baseRequest,{
      apiKey:'test-key',
      cacheDir:dir,
      variation:'repair-once',
      transport:repairSuccess,
    });
    assert.equal(repairCalls,2);
    assert.equal(recovered.attempts,2);

    let failCalls=0;
    const alwaysBroken:GeminiTransport=async()=>{
      failCalls++;
      return {text:'không phải json'};
    };
    await assert.rejects(
      ()=>writeStoryGemini(baseRequest,{
        apiKey:'test-key',
        cacheDir:dir,
        variation:'always-broken',
        transport:alwaysBroken,
      }),
      (err:unknown)=>err instanceof GeminiProviderError&&err.code==='validation'&&/1 lần tự sửa/.test(err.message),
    );
    assert.equal(failCalls,2);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('3-8. từ chối thiếu trường, enum sai, thiếu twist, sai thứ tự manh mối, trùng scene ID và lệch thời lượng',()=>{
  const valid=makeValidStory();

  // 3. Missing required fields (goal / mystery / title)
  assert.throws(
    ()=>validateGeneratedStory({...valid,goal:'',mystery:''},baseRequest),
    /Thiếu hook, mục tiêu, bí ẩn/,
  );

  // 4. Invalid enum values (location, action, prop, sound)
  assert.throws(
    ()=>validateGeneratedStory({
      ...valid,
      scenes:[{...valid.scenes[0],location:'spaceship-bridge' as never},...valid.scenes.slice(1)],
    },baseRequest),
    /schema\/twist/,
  );
  assert.throws(
    ()=>validateGeneratedStory({
      ...valid,
      scenes:[{...valid.scenes[0],actors:[{...valid.scenes[0].actors[0],action:'teleport' as never}]},...valid.scenes.slice(1)],
    },baseRequest),
    /schema\/twist/,
  );

  // 5. Missing plot twists (< 2)
  assert.throws(
    ()=>validateGeneratedStory({...valid,twists:[valid.twists[0]]},baseRequest),
    /hai cú twist/,
  );

  // 6. Invalid clue ordering (clue scene after or equal to twist scene)
  assert.throws(
    ()=>validateGeneratedStory({
      ...valid,
      twists:[{...valid.twists[0],clueScenes:['scene-5']},valid.twists[1]],
    },baseRequest),
    /manh mối xuất hiện trước đó/,
  );

  // 7. Duplicate scene IDs
  assert.throws(
    ()=>validateGeneratedStory({
      ...valid,
      scenes:[valid.scenes[0],{...valid.scenes[1],id:'scene-1'},...valid.scenes.slice(2)],
    },baseRequest),
    /mã riêng/,
  );

  // 8. Duration mismatch (> 5 seconds off target 45s)
  assert.throws(
    ()=>validateGeneratedStory({
      ...valid,
      scenes:valid.scenes.map(s=>({...s,seconds:3})),
    },baseRequest),
    /lệch quá 5 giây/,
  );
});

test('9. thiếu GEMINI_API_KEY trả về missing_key và không gọi mạng',async()=>{
  let called=false;
  const transport:GeminiTransport=async()=>{
    called=true;
    return {text:'OK'};
  };
  const check=await checkGemini({apiKey:'',probe:true,transport});
  assert.equal(check.configured,false);
  assert.equal(check.ready,false);
  assert.equal(check.status,'missing_key');
  assert.equal(called,false);

  await assert.rejects(
    ()=>writeStoryGemini(baseRequest,{apiKey:'',transport,bypassCache:true}),
    (err:unknown)=>err instanceof GeminiProviderError&&err.code==='missing_key',
  );
  assert.equal(called,false);
});

test('10-11. xử lý HTTP 429 không lặp vô hạn và HTTP 403 không làm lộ khóa API',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-gemini-http-'));
  try{
    let calls429=0;
    const rateLimited:GeminiTransport=async()=>{
      calls429++;
      const err=Object.assign(new Error('RESOURCE_EXHAUSTED quota exceeded'),{status:429});
      throw err;
    };
    await assert.rejects(
      ()=>writeStoryGemini(baseRequest,{apiKey:'AIzaSySecretTestKey123456789012345',cacheDir:dir,variation:'429',transport:rateLimited}),
      (err:unknown)=>err instanceof GeminiProviderError&&err.code==='rate_limited'&&err.httpStatus===429,
    );
    assert.equal(calls429,1);

    const check429=await checkGemini({apiKey:'test-key',probe:true,transport:rateLimited});
    assert.equal(check429.status,'rate_limited');
    assert.equal(check429.verified,false);

    let calls403=0;
    const forbidden:GeminiTransport=async()=>{
      calls403++;
      const err=Object.assign(new Error('PERMISSION_DENIED for key AIzaSySecretTestKey123456789012345'),{status:403});
      throw err;
    };
    await assert.rejects(
      ()=>writeStoryGemini(baseRequest,{apiKey:'AIzaSySecretTestKey123456789012345',cacheDir:dir,variation:'403',transport:forbidden}),
      (err:unknown)=>
        err instanceof GeminiProviderError&&
        err.code==='error'&&
        err.httpStatus===403&&
        !err.message.includes('AIzaSySecretTestKey'),
    );
    assert.equal(calls403,1);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('12-13. xử lý timeout và hủy yêu cầu (AbortSignal)',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-gemini-abort-'));
  try{
    const slowTransport:GeminiTransport=({signal})=>
      new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason??new DOMException('Aborted','AbortError')),{once:true});
      });

    // 12. Timeout
    await assert.rejects(
      ()=>writeStoryGemini(baseRequest,{
        apiKey:'test-key',
        cacheDir:dir,
        variation:'timeout-case',
        timeoutMs:40,
        transport:slowTransport,
      }),
      (err:unknown)=>err instanceof GeminiProviderError&&err.code==='timeout',
    );

    // 13. Explicit cancellation
    const controller=new AbortController();
    const promise=writeStoryGemini(baseRequest,{
      apiKey:'test-key',
      cacheDir:dir,
      variation:'cancel-case',
      timeoutMs:5000,
      signal:controller.signal,
      transport:slowTransport,
    });
    setTimeout(()=>controller.abort(),25);
    await assert.rejects(
      ()=>promise,
      (err:unknown)=>err instanceof GeminiProviderError&&err.code==='canceled',
    );
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('14. tái sử dụng cache theo model và tham số, bỏ qua cache khi tạo lại',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-gemini-cache-'));
  try{
    let calls=0;
    const transport:GeminiTransport=async()=>{
      calls++;
      return {
        text:JSON.stringify(makeValidStory({title:'Kịch bản số '+calls})),
        usage:{inputTokens:300,outputTokens:400,totalTokens:700},
      };
    };

    const first=await writeStoryGemini(baseRequest,{apiKey:'test-key',model:'gemini-4-hydrogen',cacheDir:dir,variation:'same',transport});
    assert.equal(calls,1);
    assert.equal(first.cached,false);

    // Exact same parameters -> cache hit, zero API call
    const second=await writeStoryGemini(baseRequest,{apiKey:'test-key',model:'gemini-4-hydrogen',cacheDir:dir,variation:'same',transport});
    assert.equal(calls,1);
    assert.equal(second.cached,true);
    assert.equal(second.story.title,first.story.title);

    // Different model -> cache miss, new API call
    const third=await writeStoryGemini(baseRequest,{apiKey:'test-key',model:'gemini-3.1-flash-lite',cacheDir:dir,variation:'same',transport});
    assert.equal(calls,2);
    assert.equal(third.cached,false);

    // Explicit bypassCache (regenerate) -> new API call
    const fourth=await writeStoryGemini(baseRequest,{apiKey:'test-key',model:'gemini-4-hydrogen',cacheDir:dir,variation:'same',bypassCache:true,transport});
    assert.equal(calls,3);
    assert.equal(fourth.cached,false);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('15. duyệt kịch bản từ Gemini đi qua đường dẫn import JSON và không gọi lại Gemini',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-gemini-approve-'));
  try{
    let geminiCalls=0;
    const transport:GeminiTransport=async()=>{
      geminiCalls++;
      return {text:JSON.stringify(makeValidStory())};
    };

    // Stage A: Generate draft via Gemini (1 call)
    const draft=await generateStoryDraft(baseRequest,{apiKey:'test-key',cacheDir:dir,variation:'stage-a',transport});
    assert.equal(geminiCalls,1);

    // User edits narration in preview
    const edited:Story={
      ...draft.story,
      scenes:draft.story.scenes.map((s,i)=>i===0?{...s,narration:'Đúng 0 giờ, nút tầng 7 sáng rực dù tòa nhà chỉ có 6 tầng.'}:s),
    };

    // Stage B: Approved screenplay passes into importStory (queue import path) with ZERO Gemini calls
    const importReq=requestSchema.parse({
      mode:'import',
      script:JSON.stringify(edited),
      language:edited.language,
      genre:edited.genre,
      style:edited.style,
      seconds:45,
      voice:edited.voice,
      subtitleStyle:edited.subtitleStyle,
    });
    const imported=importStory(importReq,true);
    assert.equal(geminiCalls,1);
    assert.equal(imported.title,edited.title);
    assert.equal(imported.scenes[0].narration,edited.scenes[0].narration);
    assert.equal(imported.twists.length,2);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('16. nạp .env an toàn không ghi đè biến môi trường hệ thống và không lộ khóa',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'twist-env-test-'));
  try{
    const parsed=parseEnvText([
      '# comment line',
      'GEMINI_API_KEY="local-file-key"',
      "GEMINI_MODEL='gemini-4-hydrogen'",
      'export EXTRA_VAR=hello # inline comment',
    ].join('\n'));
    assert.equal(parsed.GEMINI_API_KEY,'local-file-key');
    assert.equal(parsed.GEMINI_MODEL,'gemini-4-hydrogen');
    assert.equal(parsed.EXTRA_VAR,'hello');

    await writeFile(join(dir,'.env'),'GEMINI_API_KEY=from-dotenv\nGEMINI_MODEL=gemini-3.1-flash-lite\n','utf8');
    const targetEnv:Record<string,string|undefined>={GEMINI_API_KEY:'from-host-secret'};
    const result=loadLocalEnv(dir,targetEnv);
    assert.equal(result.loaded,true);
    assert.equal(targetEnv.GEMINI_API_KEY,'from-host-secret');
    assert.equal(targetEnv.GEMINI_MODEL,'gemini-3.1-flash-lite');

    // Verify .env.example contains no real key
    const example=await readFile(join(process.cwd(),'.env.example'),'utf8');
    assert.match(example,/^GEMINI_API_KEY=\s*$/m);
    assert.match(example,/^GEMINI_MODEL=\s*$/m);

    // Verify offline sample story still works without any API key
    const offlineJson=importStory(requestSchema.parse({mode:'import',script:JSON.stringify(tomorrow)}));
    assert.equal(offlineJson.title,tomorrow.title);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});
