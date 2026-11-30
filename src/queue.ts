import {randomUUID} from 'node:crypto';
import {access,cp,mkdir,readFile,readdir,stat} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {performance} from 'node:perf_hooks';
import {prepareAudio} from './audio.ts';
import {dataDir,defaultOutput,loadJson,saveJson} from './io.ts';
import {station,tomorrow,tomorrowDirected} from './examples.ts';
import {contactFrames,rendererStatus,renderEpisode,savePackage,verifyMedia} from './render.ts';
import {
  GEMINI_RECOMMENDED_MODELS,
  GeminiProviderError,
  geminiProvider,
  getGeminiApiKey,
  importStory,
  requestSchema,
  resolveGeminiModel,
} from './story.ts';
import type {GeminiCheckResult,GeminiUsage,GeneratedStoryResult,Request,StoryProvider} from './story.ts';
import {assess,validateStory} from './schema.ts';
import type {Story} from './schema.ts';
import {getProvider} from './voice.ts';
import {backgroundsDir,readBackground} from './background.ts';

export type Status='queued'|'writing'|'validating'|'storyboarding'|'audio'|'compiling'|'rendering'|'quality'|'completed'|'failed'|'paused'|'canceled'|'skipped';
const running=new Set<Status>(['writing','validating','storyboarding','audio','compiling','rendering','quality']);
type Job={
  id:string;
  episodeId:string;
  dir:string;
  created:string;
  completed?:string;
  status:Status;
  stage:Status;
  title?:string;
  genre?:string;
  language?:Story['language'];
  duration?:number;
  approved?:boolean;
  progress?:number;
  error?:string;
  logs:{time:string;text:string}[];
  request:Request;
  model:string;
  overrideVoice?:boolean;
  revisionOf?:string;
};
type Settings={
  model:string;
  verifiedModel:string;
  lastCheckedAt?:string;
  language:'vi'|'en';
  outputDir:string;
  onboarded:boolean;
};
type State={paused:boolean;next:number;settings:Settings;jobs:Job[]};
export type SessionUsage={
  requests:number;
  inputTokens?:number;
  outputTokens?:number;
  totalTokens?:number;
  thinkingTokens?:number;
  lastModel?:string;
  lastUpdatedAt?:string;
};

const stateFile=join(dataDir,'state.json');
const initial:State={
  paused:false,
  next:3,
  settings:{model:'',verifiedModel:'',language:'vi',outputDir:defaultOutput,onboarded:false},
  jobs:[],
};
const state=await loadJson(stateFile,initial);
for(const job of state.jobs)if(running.has(job.status)){
  job.status='queued';
  job.progress=undefined;
  append(job,'Tiếp tục từ checkpoint sau khi mở lại studio.');
}
const now=()=>new Date().toISOString();
function append(job:Job,text:string){
  job.logs.push({time:new Date().toISOString(),text});
  job.logs=job.logs.slice(-45);
}
let pending=Promise.resolve();
function persist(){
  const snapshot=structuredClone(state);
  const saving=pending.catch(()=>{}).then(()=>saveJson(stateFile,snapshot));
  pending=saving;
  return saving;
}
await persist();

let working=false;
let active:Job|undefined;
let controller:AbortController|undefined;
let closing=false;
let maintenance=false;
let activeStoryProvider:StoryProvider=geminiProvider;
let lastGeminiCheck:GeminiCheckResult|undefined;
let sessionUsage:SessionUsage={requests:0};

export function setStoryProvider(provider:StoryProvider){
  activeStoryProvider=provider;
  lastGeminiCheck=undefined;
}

function recordUsage(model:string,usage?:GeminiUsage,countRequest=true){
  if(countRequest)sessionUsage.requests+=1;
  sessionUsage.lastModel=model;
  sessionUsage.lastUpdatedAt=now();
  if(!usage)return;
  if(usage.inputTokens!==undefined)sessionUsage.inputTokens=(sessionUsage.inputTokens??0)+usage.inputTokens;
  if(usage.outputTokens!==undefined)sessionUsage.outputTokens=(sessionUsage.outputTokens??0)+usage.outputTokens;
  if(usage.totalTokens!==undefined)sessionUsage.totalTokens=(sessionUsage.totalTokens??0)+usage.totalTokens;
  if(usage.thinkingTokens!==undefined)sessionUsage.thinkingTokens=(sessionUsage.thinkingTokens??0)+usage.thinkingTokens;
}

const checkpoint=(job:Job)=>join(dataDir,'checkpoints',job.id);
export const importsDir=join(dataDir,'audio-imports');
export const findJob=(id:string)=>state.jobs.find(job=>job.id===id);
export const queueView=()=>({
  ...state,
  settings:{
    model:state.settings.model,
    effectiveModel:resolveGeminiModel(state.settings.model),
    language:state.settings.language,
    outputDir:state.settings.outputDir,
    onboarded:state.settings.onboarded,
  },
  jobs:state.jobs.map(job=>({...job,request:{...job.request,script:undefined,audioImports:undefined}})),
});

/**
 * Passive health check for /api/state polling.
 * Never makes a live Gemini API request.
 */
export async function health(){
  const model=resolveGeminiModel(state.settings.model);
  const passive=await activeStoryProvider.check(model,false);
  let aiStatus:GeminiCheckResult=passive;

  if(passive.configured){
    if(lastGeminiCheck&&lastGeminiCheck.model===model){
      aiStatus={...lastGeminiCheck,configured:true};
    }else if(state.settings.verifiedModel===model){
      aiStatus={
        ready:true,
        configured:true,
        verified:true,
        status:'verified',
        model,
        checkedAt:state.settings.lastCheckedAt,
        detail:`Kết nối Gemini đã được xác minh cho model ${model}.`,
      };
    }
  }else{
    lastGeminiCheck=undefined;
  }

  return {
    ai:{
      ...aiStatus,
      usage:sessionUsage.requests>0?{...sessionUsage}:undefined,
      recommendedModels:GEMINI_RECOMMENDED_MODELS,
    },
    renderer:rendererStatus(),
    voice:{vi:getProvider('vi').id.split(':')[0],en:getProvider('en').id.split(':')[0]},
  };
}

export async function changeSettings(update:Partial<Omit<Settings,'verifiedModel'|'lastCheckedAt'>>){
  if(update.outputDir){
    if(!/^([a-zA-Z]:[\\/]|\/)/.test(update.outputDir)){
      throw Error('Nhập đường dẫn đầy đủ đến một thư mục trên máy.');
    }
    const resolvedOutput=resolve(update.outputDir);
    const resolvedData=resolve(dataDir);
    const sameOrInside=process.platform==='win32'
      ? resolvedOutput.toLowerCase()===resolvedData.toLowerCase()||resolvedOutput.toLowerCase().startsWith(resolvedData.toLowerCase()+sep)
      : resolvedOutput===resolvedData||resolvedOutput.startsWith(resolvedData+sep);
    if(sameOrInside){
      throw Error('Chọn thư mục lưu phim bên ngoài thư mục dữ liệu Studio.');
    }
    await mkdir(resolvedOutput,{recursive:true});
    update.outputDir=resolvedOutput;
  }
  const previousEffective=resolveGeminiModel(state.settings.model);
  Object.assign(state.settings,update);
  const nextEffective=resolveGeminiModel(state.settings.model);
  if(nextEffective!==previousEffective){
    state.settings.verifiedModel='';
    state.settings.lastCheckedAt=undefined;
    lastGeminiCheck=undefined;
  }
  await persist();
}

/**
 * Explicit Gemini connection test triggered only by user action (POST /api/gemini-check).
 */
export async function verifyAI(signal?:AbortSignal):Promise<GeminiCheckResult>{
  const model=resolveGeminiModel(state.settings.model);
  const check=await activeStoryProvider.check(model,true,signal);
  if(check.configured){
    recordUsage(model,check.usage,true);
  }
  if(resolveGeminiModel(state.settings.model)===model){
    lastGeminiCheck=check;
    state.settings.verifiedModel=check.verified?model:'';
    state.settings.lastCheckedAt=check.checkedAt;
    await persist();
  }
  return check;
}

/**
 * Stage A: Generate and validate a Gemini screenplay draft for review & editing
 * directly inside TWIST FACTORY before queueing production.
 */
export async function generateDraft(
  request:Request,
  options?:{bypassCache?:boolean;signal?:AbortSignal;variation?:string},
):Promise<GeneratedStoryResult>{
  if(request.mode==='prompt'&&!request.idea.trim()){
    throw Error('Hãy nhập một ý tưởng ngắn trước khi viết kịch bản.');
  }
  const model=resolveGeminiModel(state.settings.model);
  const recent=state.jobs
    .filter(j=>j.status==='completed'&&j.title)
    .slice(-8)
    .map(j=>j.title+' · '+(j.genre??''));
  const variation=options?.variation??(options?.bypassCache?randomUUID():'preview-draft');
  const signal=options?.signal??new AbortController().signal;

  try{
    const result=await activeStoryProvider.write(request,model,recent,variation,signal,{
      bypassCache:options?.bypassCache,
    });
    if(!result.cached){
      recordUsage(model,result.usage,true);
      const checkedAt=now();
      lastGeminiCheck={
        ready:true,
        configured:true,
        verified:true,
        status:'verified',
        model,
        checkedAt,
        usage:result.usage,
        detail:`Gemini đã tạo kịch bản thành công với model ${model}.`,
      };
      state.settings.verifiedModel=model;
      state.settings.lastCheckedAt=checkedAt;
      await persist();
    }
    return result;
  }catch(error){
    if(error instanceof GeminiProviderError&&['rate_limited','model_unavailable','error'].includes(error.code)){
      const checkedAt=now();
      lastGeminiCheck={
        ready:false,
        configured:Boolean(getGeminiApiKey()),
        verified:false,
        status:error.code as GeminiCheckResult['status'],
        model,
        checkedAt,
        detail:error.message,
      };
    }
    throw error;
  }
}

function sampleStory(source:Request['source']){
  if(source==='station')return station;
  return getProvider('vi').id.startsWith('piper:')?tomorrowDirected:tomorrow;
}

export async function enqueue(request:Request,options:{overrideVoice?:boolean;revisionOf?:string;approvedFromGemini?:boolean}={}){
  const model=resolveGeminiModel(state.settings.model);
  if(!rendererStatus().ready)throw Error('Bộ dựng chưa sẵn sàng. Kiểm tra Chrome hoặc Edge và chạy lại Setup.');
  if(request.mode==='auto'||request.mode==='prompt'){
    if(request.mode==='prompt'&&!request.idea.trim())throw Error('Hãy nhập một ý tưởng ngắn.');
    const passive=await activeStoryProvider.check(model,false);
    if(!passive.configured){
      throw Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Hãy thêm khóa API trong Cài đặt hoặc dùng Nhập kịch bản.');
    }
  }
  const story=request.mode==='import'
    ? importStory(request,options.overrideVoice)
    : request.mode==='sample'
      ? sampleStory(request.source)
      : undefined;
  if(story&&options.approvedFromGemini){
    validateStory(story,true);
  }
  if(request.background)await readBackground(request.background);
  if(story){
    for(const [scene,id] of Object.entries(request.audioImports)){
      if(!story.scenes.some(s=>s.id===scene))throw Error('Không tìm thấy mã cảnh '+scene+'.');
      await access(join(importsDir,id+'.wav')).catch(()=>{throw Error('Không tìm thấy audio đã tải của cảnh '+scene+'.');});
    }
  }else if(Object.keys(request.audioImports).length){
    throw Error('Âm thanh WAV chỉ dùng với phim mẫu hoặc kịch bản có mã cảnh.');
  }
  const created=now(),jobs:Job[]=[];
  for(let i=0;i<(request.mode==='import'||request.mode==='sample'?1:request.count);i++){
    const id=randomUUID();
    const episodeId='episode-'+String(state.next++).padStart(4,'0')+'-'+id.slice(0,6);
    const job:Job={
      id,
      episodeId,
      dir:join(state.settings.outputDir,episodeId),
      created,
      status:state.paused?'paused':'queued',
      stage:'queued',
      request,
      model,
      title:story?.title,
      genre:story?.genre??request.genre,
      language:story?.language??request.language,
      logs:[],
      overrideVoice:options.overrideVoice,
      revisionOf:options.revisionOf,
    };
    append(job,options.approvedFromGemini?'Đã duyệt kịch bản Gemini và thêm vào hàng đợi (không gọi lại Gemini).':'Thêm vào hàng đợi.');
    if(story){
      const dir=checkpoint(job);
      await mkdir(dir,{recursive:true});
      await saveJson(join(dir,'story.json'),story);
    }
    state.jobs.push(job);
    jobs.push(job);
  }
  await persist();
  kick();
  return jobs.map(j=>j.id);
}

class QueuePause extends Error {}
async function stage(job:Job,status:Status,message:string,signal:AbortSignal){
  signal.throwIfAborted();
  if(state.paused||closing)throw new QueuePause();
  job.status=job.stage=status;
  job.progress=undefined;
  append(job,message);
  await persist();
}
async function run(job:Job,signal:AbortSignal){
  const dir=checkpoint(job);
  await mkdir(dir,{recursive:true});
  await mkdir(job.dir,{recursive:true});
  const start=performance.now();
  const storyFile=join(dir,'story.json'),audioFile=join(dir,'audio.json'),renderedFile=join(dir,'render.json');
  let story=await loadJson<Story|null>(storyFile,null);
  if(!story){
    await stage(
      job,
      'writing',
      job.request.mode==='sample'
        ? 'Đọc kịch bản mẫu.'
        : job.request.mode==='import'
          ? 'Đọc kịch bản đã nhập.'
          : `Biên kịch bằng Gemini (${job.model}).`,
      signal,
    );
    if(job.request.mode==='sample')story=sampleStory(job.request.source);
    else if(job.request.mode==='import')story=importStory(job.request,job.overrideVoice);
    else{
      const recent=state.jobs
        .filter(j=>j.status==='completed'&&j.title)
        .slice(-8)
        .map(j=>j.title+' · '+(j.genre??''));
      const generated=await activeStoryProvider.write(job.request,job.model,recent,job.id,signal);
      if(!generated.cached)recordUsage(job.model,generated.usage,true);
      story=generated.story;
    }
    await stage(job,'validating','Kiểm tra dữ liệu cảnh và manh mối.',signal);
    story=validateStory(story,job.request.mode!=='import');
    await saveJson(storyFile,story);
  }else{
    append(job,'Dùng lại kịch bản đã lưu trong checkpoint (không gọi lại Gemini).');
  }
  job.title=story.title;
  job.language=story.language;
  job.genre=story.genre;
  let audio=await loadJson<Awaited<ReturnType<typeof prepareAudio>>|null>(audioFile,null);
  if(audio&&!await access(join(dir,'mix.wav')).then(()=>true,()=>false))audio=null;
  if(!audio){
    await stage(job,'storyboarding','Lập danh sách cảnh, nhân vật và góc máy.',signal);
    await saveJson(join(dir,'scene-plan.json'),{scenes:story.scenes,review:assess(story)});
    await stage(job,'audio','Tạo hoặc đọc WAV, dựng nhạc và hiệu ứng.',signal);
    const audioImports=Object.fromEntries(Object.entries(job.request.audioImports).map(([scene,id])=>[scene,join(importsDir,id+'.wav')]));
    audio=await prepareAudio(story,dir,join(dataDir,'audio-cache'),audioImports,()=>signal.throwIfAborted());
    if(job.request.background)audio.film.background=await readBackground(job.request.background);
    await saveJson(audioFile,audio);
  }
  job.duration=audio.film.frames/30;
  let rendered=await loadJson<{name:string;seconds:number}|null>(renderedFile,null);
  if(rendered&&!await access(join(job.dir,rendered.name)).then(()=>true,()=>false))rendered=null;
  if(!rendered){
    await stage(job,'compiling','Chốt timeline từ thời lượng âm thanh đã đo.',signal);
    const audioName=join(job.dir,'mix.wav');
    const {copyFile,rm}=await import('node:fs/promises');
    await copyFile(join(dir,'mix.wav'),audioName);
    await stage(job,'rendering','Dựng và mã hóa video bằng Remotion.',signal);
    const renderStart=performance.now();
    let lastSave=0;
    try{
      await renderEpisode(audio.film,job.dir,job.request.preview,progress=>{
        job.progress=progress;
        if(Date.now()-lastSave>2200){
          lastSave=Date.now();
          void persist().catch(console.error);
        }
      },signal);
    }finally{await rm(audioName,{force:true});}
    rendered={name:job.request.preview?'preview.mp4':'final.mp4',seconds:(performance.now()-renderStart)/1000};
    await saveJson(renderedFile,rendered);
  }
  await stage(job,'quality','Mở video, đọc luồng hình và tiếng, trích khung đại diện.',signal);
  const file=join(job.dir,rendered.name);
  const quality=await verifyMedia(file,audio.film,audio,job.request.preview,signal);
  await saveJson(join(job.dir,'quality-report.json'),{...quality,renderSeconds:rendered.seconds,totalSeconds:(performance.now()-start)/1000});
  if(!quality.pass)throw Error('Video chưa qua kiểm tra: '+Object.entries(quality.checks).filter(([,pass])=>!pass).map(([name])=>name).join(', '));
  await contactFrames(file,audio.film,job.dir,signal);
  await savePackage(audio.film,job.dir,Boolean(Object.keys(job.request.audioImports).length));
  signal.throwIfAborted();
  job.completed=now();
  job.stage=job.status='completed';
  job.progress=100;
  append(job,'Đã kiểm tra kỹ thuật. Chờ bạn xem và duyệt phim.');
}
function kick(){
  if(working||state.paused||closing||maintenance)return;
  working=true;
  void (async()=>{
    try{
      while(!state.paused&&!closing){
        const job=state.jobs.find(j=>j.status==='queued'||j.status==='paused');
        if(!job)break;
        active=job;
        controller=new AbortController();
        try{await run(job,controller.signal);}
        catch(error){
          if(closing||error instanceof QueuePause){job.status=closing?'queued':'paused';job.progress=undefined;append(job,'Đã giữ các công đoạn có checkpoint.');}
          else if(controller.signal.aborted){job.status='canceled';job.progress=undefined;append(job,'Đã hủy tác vụ.');}
          else{job.status='failed';job.error=error instanceof Error?error.message:String(error);append(job,job.error);}
        }finally{active=undefined;controller=undefined;await persist();}
      }
    }catch(error){console.error(error);}
    finally{working=false;}
  })();
}
export const resumeStartup=kick;
export async function setPause(paused:boolean){
  state.paused=paused;
  for(const job of state.jobs){
    if(paused&&job.status==='queued'&&job!==active)job.status='paused';
    else if(!paused&&job.status==='paused')job.status='queued';
  }
  await persist();
  if(!paused)kick();
}
export async function actionJob(id:string,action:'cancel'|'retry'|'skip'|'approve'){
  const job=findJob(id);
  if(!job)throw Error('Không tìm thấy tập phim.');
  if(action==='approve'&&job.status==='completed'){
    const meta=join(job.dir,'metadata.json');
    const current=await loadJson<Record<string,unknown>>(meta);
    await saveJson(meta,{...current,review:'Đã duyệt',approvedAt:now()});
    job.approved=true;
    append(job,'Người dùng đã duyệt phim.');
  }else if(action==='cancel'&&job===active){controller?.abort();}
  else if(action==='cancel'&&(job.status==='queued'||job.status==='paused')){job.status='canceled';append(job,'Đã hủy tác vụ.');}
  else if(action==='skip'&&job.status==='failed'){job.status='skipped';append(job,'Đã bỏ qua lỗi của tập này.');}
  else if(action==='retry'&&['failed','skipped','canceled'].includes(job.status)){
    job.status=state.paused?'paused':'queued';
    job.error=undefined;
    job.progress=undefined;
    if(job.stage==='quality'&&job.logs.at(-1)?.text.includes('chưa qua kiểm tra')){
      const {rm}=await import('node:fs/promises');
      await rm(join(checkpoint(job),'render.json'),{force:true});
    }
    append(job,'Thử lại từ checkpoint gần nhất.');
  }else throw Error('Tác vụ không phù hợp với trạng thái phim.');
  await persist();
  kick();
}
export async function revise(id:string,changes:{script?:string;voice?:Story['voice'];preview?:boolean}){
  const job=findJob(id);
  const dir=job?.dir??(/^episode-000[12]$/.test(id)?join(defaultOutput,id):undefined);
  if(!dir)throw Error('Không tìm thấy bản gốc.');
  const board=await loadJson<{story:Story}>(join(dir,'storyboard.json'));
  const story=changes.script??JSON.stringify({...board.story,voice:changes.voice??board.story.voice});
  return enqueue({
    ...initialRequest,
    mode:'import',
    script:story,
    preview:changes.preview??false,
    voice:changes.voice??board.story.voice,
    subtitleStyle:board.story.subtitleStyle,
    audioImports:job?.request.audioImports??{},
    background:job?.request.background,
  },{revisionOf:id,overrideVoice:Boolean(changes.voice)});
}
const initialRequest:Request={
  mode:'import',
  script:'',
  idea:'',
  genre:'Mystery',
  style:'cinematic',
  language:'vi',
  seconds:45,
  count:1,
  voice:'narrator',
  subtitleStyle:'cinematic',
  preview:false,
  source:'tomorrow',
  audioImports:{},
};
export const packaged=async()=>{
  const results=[];
  for(const [id,story] of [['episode-0001',tomorrow],['episode-0002',station]] as const){
    const dir=join(defaultOutput,id);
    const preview=id.endsWith('2');
    const quality=await loadJson<{pass:boolean;duration:number}|null>(join(dir,'quality-report.json'),null);
    if(quality?.pass&&await stat(join(dir,preview?'preview.mp4':'final.mp4')).then(()=>true,()=>false)){
      results.push({id,title:story.title,genre:story.genre,language:story.language,duration:quality.duration,request:{preview},status:'completed',sample:true});
    }
  }
  return results;
};
export async function closeQueue(){
  closing=true;
  controller?.abort();
  const until=Date.now()+8000;
  while(working&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,125));
  await pending;
}
export async function readCheckpoint(id:string){
  const job=findJob(id);
  if(!job)return;
  return readFile(join(checkpoint(job),'story.json'),'utf8');
}

const backupsDir=join(dataDir,'backups');
export const backupList=async()=>{
  const entries=await readdir(backupsDir,{withFileTypes:true}).catch(()=>[]);
  const result:{id:string;created:string;count:number}[]=[];
  for(const entry of entries){
    if(!entry.isDirectory()||!/^[a-f0-9-]{36}$/.test(entry.name))continue;
    const snapshot=await loadJson<{created:string;jobs:Job[]}|null>(join(backupsDir,entry.name,'snapshot.json'),null).catch(()=>null);
    if(snapshot&&Array.isArray(snapshot.jobs))result.push({id:entry.name,created:snapshot.created,count:snapshot.jobs.length});
  }
  return result.sort((a,b)=>b.created.localeCompare(a.created));
};
async function copyPresent(src:string,dst:string,force=false){
  if(!await access(src).then(()=>true,()=>false))return;
  await mkdir(join(dst,'..'),{recursive:true});
  await cp(src,dst,{recursive:true,force,errorOnExist:false});
}
async function whileIdle<T>(task:()=>Promise<T>){
  if(working||maintenance||closing)throw Error('Chờ công đoạn hiện tại kết thúc rồi thử lại.');
  maintenance=true;
  try{return await task();}finally{maintenance=false;kick();}
}
export const createBackup=()=>whileIdle(async()=>{
  const project=structuredClone(state);
  const id=randomUUID(),dir=join(backupsDir,id);
  await mkdir(dir,{recursive:true});
  await copyPresent(importsDir,join(dir,'audio-imports'));
  await copyPresent(backgroundsDir,join(dir,'backgrounds'));
  for(const job of project.jobs){
    await copyPresent(job.dir,join(dir,'episodes',job.episodeId));
    await copyPresent(checkpoint(job),join(dir,'checkpoints',job.id));
  }
  await saveJson(join(dir,'snapshot.json'),{created:now(),jobs:project.jobs});
  return {id,dir};
});
export const restoreBackup=(id:string)=>whileIdle(async()=>{
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Mã sao lưu không hợp lệ.');
  const dir=join(backupsDir,id);
  const snapshot=await loadJson<{jobs:Job[]}>(join(dir,'snapshot.json'));
  if(!Array.isArray(snapshot.jobs))throw Error('Tệp sao lưu không hợp lệ.');
  const jobs:Job[]=[];
  for(const value of snapshot.jobs){
    const job=structuredClone(value);
    if(!/^[a-f0-9-]{36}$/.test(job.id)||!/^episode-\d{4,}-[a-f0-9]{6}$/.test(job.episodeId))throw Error('Mã tập trong bản sao lưu không hợp lệ.');
    if(state.jobs.some(j=>j.id===job.id)||jobs.some(j=>j.id===job.id))continue;
    job.request=requestSchema.parse(job.request);
    job.logs=Array.isArray(job.logs)?job.logs.slice(-45):[];
    job.dir=join(state.settings.outputDir,job.episodeId);
    job.status=running.has(job.status)||job.status==='queued'?'paused':job.status;
    append(job,'Đã khôi phục từ bản sao lưu.');
    jobs.push(job);
  }
  if(!jobs.length)return {count:0};
  await copyPresent(join(dir,'audio-imports'),importsDir);
  await copyPresent(join(dir,'backgrounds'),backgroundsDir);
  for(const job of jobs){
    const dirExists=await access(job.dir).then(()=>true,()=>false);
    if(dirExists){
      const rev=randomUUID().slice(0,6);
      job.dir=join(state.settings.outputDir,job.episodeId+'-restore-'+rev);
    }
    await copyPresent(join(dir,'episodes',job.episodeId),job.dir);
    await copyPresent(join(dir,'checkpoints',job.id),checkpoint(job));
  }
  state.jobs.push(...jobs);
  state.next=Math.max(state.next,...jobs.map(job=>Number(job.episodeId.split('-')[1])+1));
  if(jobs.some(job=>job.status==='paused'))state.paused=true;
  await persist();
  return {count:jobs.length};
});
