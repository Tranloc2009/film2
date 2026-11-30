import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {GoogleGenAI} from '@google/genai';
import {z} from 'zod';
import {dataDir,loadJson,saveJson} from './io.ts';
import {
  actions,
  assess,
  emotions,
  locations,
  moves,
  people,
  profiles,
  props,
  shots,
  sounds,
  storySchema,
  styles,
  subtitleStyles,
  themes,
  validateStory,
} from './schema.ts';
import type {Scene,Story} from './schema.ts';

export const DEFAULT_GEMINI_MODEL='gemini-4-hydrogen';
export const GEMINI_PROMPT_VERSION='gemini-screenplay-v2';
export const DEFAULT_GEMINI_TIMEOUT_MS=90_000;

export const GEMINI_RECOMMENDED_MODELS=[
  {id:'gemini-4-hydrogen',label:'Gemini 4 Flash (Mặc định tiết kiệm)',tier:'flash'},
  {id:'gemini-3.1-flash-lite',label:'Gemini 3.1 Flash Lite (Nhanh, siêu nhẹ)',tier:'lite'},
  {id:'gemini-4-neon',label:'Gemini 4 Pro (Kịch bản phức tạp, gói trả phí)',tier:'pro'},
  {id:'gemini-2.5-flash',label:'Gemini 2.5 Flash (Ổn định)',tier:'flash'},
] as const;

export const requestSchema=z.object({
  mode:z.enum(['auto','prompt','import','sample']),
  idea:z.string().max(3000).default(''),
  script:z.string().max(65000).default(''),
  language:z.enum(['vi','en']).default('vi'),
  genre:z.enum(themes).default('Mystery'),
  style:z.enum(styles).default('cinematic'),
  seconds:z.union([z.literal(30),z.literal(45),z.literal(60)]).default(45),
  count:z.union([z.literal(1),z.literal(3),z.literal(5),z.literal(7)]).default(1),
  subtitleStyle:z.enum(subtitleStyles).default('cinematic'),
  voice:z.enum(profiles).default('narrator'),
  preview:z.boolean().default(false),
  source:z.enum(['tomorrow','station']).default('tomorrow'),
  background:z.uuid().optional(),
  audioImports:z.record(z.string().regex(/^[a-z0-9-]{1,25}$/),z.uuid()).default({}),
});
export type Request=z.infer<typeof requestSchema>;

export type GeminiHealthStatus=
  |'missing_key'
  |'unverified'
  |'verified'
  |'rate_limited'
  |'model_unavailable'
  |'error';

export type GeminiUsage={
  inputTokens?:number;
  outputTokens?:number;
  totalTokens?:number;
  thinkingTokens?:number;
};

export type GeminiCheckResult={
  ready:boolean;
  configured:boolean;
  verified:boolean;
  status:GeminiHealthStatus;
  model:string;
  detail:string;
  checkedAt?:string;
  usage?:GeminiUsage;
};

export type GeneratedStoryResult={
  story:Story;
  model:string;
  cached:boolean;
  attempts:number;
  usage?:GeminiUsage;
  quality:ReturnType<typeof assess>;
  warnings:string[];
};

export type GeminiCallParams={
  apiKey:string;
  model:string;
  systemInstruction?:string;
  input:string;
  responseSchema?:Record<string,unknown>;
  signal:AbortSignal;
};

export type GeminiCallResponse={
  text:string;
  usage?:GeminiUsage;
  api?:'interactions'|'generateContent';
};

export type GeminiTransport=(params:GeminiCallParams)=>Promise<GeminiCallResponse>;

export class GeminiProviderError extends Error {
  readonly code:GeminiHealthStatus|'timeout'|'canceled'|'validation';
  readonly httpStatus?:number;
  readonly retryable:boolean;

  constructor(
    message:string,
    code:GeminiHealthStatus|'timeout'|'canceled'|'validation',
    options?:{httpStatus?:number;retryable?:boolean},
  ){
    super(message);
    this.name='GeminiProviderError';
    this.code=code;
    this.httpStatus=options?.httpStatus;
    this.retryable=options?.retryable??false;
  }
}

function stripUnsupportedSchemaKeywords(node:unknown):unknown{
  if(Array.isArray(node))return node.map(stripUnsupportedSchemaKeywords);
  if(!node||typeof node!=='object')return node;
  const source=node as Record<string,unknown>;
  const cleaned:Record<string,unknown>={};
  const drop=new Set(['$schema','$id','$defs','default','additionalProperties','propertyNames','exclusiveMinimum','exclusiveMaximum']);
  for(const [key,value] of Object.entries(source)){
    if(drop.has(key))continue;
    if(key==='properties'&&value&&typeof value==='object'&&!Array.isArray(value)){
      const propsOut:Record<string,unknown>={};
      for(const [propKey,propVal] of Object.entries(value as Record<string,unknown>)){
        propsOut[propKey]=stripUnsupportedSchemaKeywords(propVal);
      }
      cleaned[key]=propsOut;
    }else{
      cleaned[key]=stripUnsupportedSchemaKeywords(value);
    }
  }
  if(cleaned.type==='object'&&cleaned.properties&&typeof cleaned.properties==='object'){
    const keys=Object.keys(cleaned.properties as Record<string,unknown>);
    if(Array.isArray(cleaned.required)){
      cleaned.required=(cleaned.required as string[]).filter(k=>keys.includes(k));
    }
  }
  return cleaned;
}

/**
 * Generates a Gemini-compatible JSON Schema directly from the canonical
 * Zod storySchema in src/schema.ts.
 */
export function buildGeminiStoryJsonSchema():Record<string,unknown>{
  const raw=z.toJSONSchema(storySchema,{io:'input'}) as Record<string,unknown>;
  return stripUnsupportedSchemaKeywords(raw) as Record<string,unknown>;
}

const canonicalSchema=buildGeminiStoryJsonSchema();

export const promptTemplate=
  'Viết một phim ngắn nguyên bản (dọc 9:16) với lời kể tự nhiên, giàu hình ảnh và ít nhất 2 cú twist hợp lý. '+
  'Trả về duy nhất một object JSON theo schema bên dưới. '+
  'Cảnh đầu phải có beat="hook" mở màn dưới 3 giây; cảnh cuối phải có beat="ending" khiến người xem nhìn lại các cảnh trước. '+
  'Có nhân vật chính rõ ràng, động cơ (goal) và bí ẩn trung tâm (mystery). '+
  'Mỗi cú twist phải chỉ rõ cảnh tiết lộ, điều khán giả tưởng ban đầu (belief), sự thật (truth), danh sách clueScenes xuất hiện trước cảnh twist và quan hệ nhân quả (cause). '+
  'Không dùng các mô-típ sáo rỗng như "tất cả chỉ là giấc mơ", "nhân vật chính đã chết ngẫu nhiên", "phép màu siêu nhiên giải quyết mọi thứ" hay "nhân vật không liên quan bỗng là hung thủ". '+
  'Dùng tọa độ x trong 100–430, props y trong 420–560. Chỉ dùng đúng ID trong các enum của schema.\n'+
  JSON.stringify(canonicalSchema);

export function resolveGeminiModel(configuredModel?:string,envModel=process.env.GEMINI_MODEL):string{
  const chosen=configuredModel?.trim()||envModel?.trim()||DEFAULT_GEMINI_MODEL;
  return chosen;
}

export function getGeminiApiKey(overrideKey?:string):string{
  const key=(overrideKey??process.env.GEMINI_API_KEY??'').trim();
  return key;
}

function redactSecrets(text:string):string{
  return text
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g,'[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi,'$1[REDACTED]');
}

function normalizeUsage(raw:unknown):GeminiUsage|undefined{
  if(!raw||typeof raw!=='object')return undefined;
  const u=raw as Record<string,unknown>;
  const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?Math.round(v):undefined;
  const inputTokens=num(u.total_input_tokens??u.input_tokens??u.promptTokenCount??u.inputTokens);
  const outputTokens=num(u.total_output_tokens??u.output_tokens??u.candidatesTokenCount??u.outputTokens);
  const totalTokens=num(u.total_tokens??u.totalTokenCount??u.totalTokens);
  const thinkingTokens=num(u.total_thought_tokens??u.thought_tokens??u.thoughtsTokenCount??u.thinkingTokens);
  if(inputTokens===undefined&&outputTokens===undefined&&totalTokens===undefined&&thinkingTokens===undefined){
    return undefined;
  }
  return {
    ...(inputTokens!==undefined?{inputTokens}:{}),
    ...(outputTokens!==undefined?{outputTokens}:{}),
    ...(totalTokens!==undefined?{totalTokens}:{}),
    ...(thinkingTokens!==undefined?{thinkingTokens}:{}),
  };
}

function mergeUsage(a?:GeminiUsage,b?:GeminiUsage):GeminiUsage|undefined{
  if(!a)return b;
  if(!b)return a;
  const sum=(x?:number,y?:number)=>x===undefined&&y===undefined?undefined:(x??0)+(y??0);
  return {
    ...(sum(a.inputTokens,b.inputTokens)!==undefined?{inputTokens:sum(a.inputTokens,b.inputTokens)}:{}),
    ...(sum(a.outputTokens,b.outputTokens)!==undefined?{outputTokens:sum(a.outputTokens,b.outputTokens)}:{}),
    ...(sum(a.totalTokens,b.totalTokens)!==undefined?{totalTokens:sum(a.totalTokens,b.totalTokens)}:{}),
    ...(sum(a.thinkingTokens,b.thinkingTokens)!==undefined?{thinkingTokens:sum(a.thinkingTokens,b.thinkingTokens)}:{}),
  };
}

function extractInteractionText(interaction:unknown):string{
  if(!interaction||typeof interaction!=='object')return '';
  const obj=interaction as {
    output_text?:string|null;
    steps?:Array<{type?:string;content?:Array<{type?:string;text?:string}>}>;
    outputs?:Array<{type?:string;text?:string}>;
  };
  if(typeof obj.output_text==='string'&&obj.output_text.trim())return obj.output_text.trim();
  if(Array.isArray(obj.steps)){
    const parts:string[]=[];
    for(const step of obj.steps){
      if(step.type==='model_output'&&Array.isArray(step.content)){
        for(const item of step.content){
          if(item.type==='text'&&typeof item.text==='string')parts.push(item.text);
        }
      }
    }
    if(parts.length)return parts.join('').trim();
  }
  if(Array.isArray(obj.outputs)){
    const parts=obj.outputs
      .filter(o=>o.type==='text'&&typeof o.text==='string')
      .map(o=>o.text as string);
    if(parts.length)return parts.join('').trim();
  }
  return '';
}

export function extractJsonText(raw:string):string{
  const trimmed=raw.trim();
  if(!trimmed)return '';
  const fenced=trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if(fenced?.[1])return fenced[1].trim();
  if(trimmed.startsWith('{')||trimmed.startsWith('['))return trimmed;
  const objMatch=trimmed.match(/\{[\s\S]*\}/);
  return objMatch?objMatch[0].trim():trimmed;
}

function getHttpStatus(error:unknown):number|undefined{
  if(!error||typeof error!=='object')return undefined;
  const e=error as {status?:unknown;statusCode?:unknown;code?:unknown;response?:{status?:unknown}};
  const candidates=[e.status,e.statusCode,e.response?.status,typeof e.code==='number'?e.code:undefined];
  for(const c of candidates){
    if(typeof c==='number'&&c>=100&&c<600)return c;
  }
  const msg=error instanceof Error?error.message:String(error);
  const match=msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match?Number(match[1]):undefined;
}

export function classifyGeminiError(error:unknown,model:string,externalSignal?:AbortSignal):GeminiProviderError{
  if(error instanceof GeminiProviderError)return error;
  if(externalSignal?.aborted){
    return new GeminiProviderError('Đã hủy yêu cầu tạo kịch bản Gemini.','canceled');
  }
  const rawMessage=redactSecrets(error instanceof Error?error.message:String(error));
  const lower=rawMessage.toLowerCase();
  const status=getHttpStatus(error);
  const name=error instanceof Error?error.name:'';

  if(name==='TimeoutError'||lower.includes('timeout')||lower.includes('timed out')||lower.includes('quá thời gian')){
    return new GeminiProviderError('Gemini phản hồi quá thời gian chờ. Vui lòng thử lại sau.','timeout',{httpStatus:408});
  }
  if(name==='AbortError'||lower.includes('aborted')||lower.includes('cancelled')||lower.includes('canceled')){
    return new GeminiProviderError('Đã hủy yêu cầu tạo kịch bản Gemini.','canceled');
  }
  if(status===429||lower.includes('resource_exhausted')||lower.includes('rate limit')||lower.includes('quota')){
    return new GeminiProviderError(
      'Gemini API đang bị giới hạn tốc độ hoặc hết hạn mức (HTTP 429). Vui lòng đợi một lát hoặc kiểm tra hạn mức gói API.',
      'rate_limited',
      {httpStatus:429},
    );
  }
  if(status===404||lower.includes('not_found')||lower.includes('model not found')||lower.includes('is not found')){
    return new GeminiProviderError(
      `Model "${model}" không khả dụng trên dự án API hiện tại (HTTP 404). Hãy đổi model trong Cài đặt.`,
      'model_unavailable',
      {httpStatus:404},
    );
  }
  if(status===403||status===401||lower.includes('permission_denied')||lower.includes('api_key_invalid')||lower.includes('invalid api key')||lower.includes('unauthenticated')){
    return new GeminiProviderError(
      'GEMINI_API_KEY không hợp lệ hoặc không có quyền truy cập model này (HTTP '+(status??403)+'). Kiểm tra khóa trong Settings → Secrets (AI Studio) hoặc tệp .env cục bộ.',
      'error',
      {httpStatus:status??403},
    );
  }
  return new GeminiProviderError(
    'Lỗi kết nối Gemini API'+(status?` (HTTP ${status})`:'')+': '+rawMessage.slice(0,260),
    'error',
    {httpStatus:status},
  );
}

function createTimeoutController(timeoutMs:number,externalSignal?:AbortSignal){
  const controller=new AbortController();
  const timer=setTimeout(()=>{
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`,'TimeoutError'));
  },timeoutMs);
  const onExternalAbort=()=>{
    clearTimeout(timer);
    controller.abort(externalSignal?.reason??new DOMException('Aborted','AbortError'));
  };
  if(externalSignal){
    if(externalSignal.aborted){
      onExternalAbort();
    }else{
      externalSignal.addEventListener('abort',onExternalAbort,{once:true});
    }
  }
  return {
    signal:controller.signal,
    cleanup:()=>{
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort',onExternalAbort);
    },
  };
}

function raceWithSignal<T>(promise:Promise<T>,signal:AbortSignal,timeoutMessage?:string):Promise<T>{
  if(signal.aborted){
    return Promise.reject(signal.reason??new DOMException(timeoutMessage??'Aborted','AbortError'));
  }
  return new Promise<T>((resolve,reject)=>{
    const onAbort=()=>{
      reject(signal.reason??new DOMException(timeoutMessage??'Aborted','AbortError'));
    };
    signal.addEventListener('abort',onAbort,{once:true});
    promise.then(
      value=>{signal.removeEventListener('abort',onAbort);resolve(value);},
      err=>{signal.removeEventListener('abort',onAbort);reject(err);},
    );
  });
}

function shouldFallbackToGenerateContent(error:unknown):boolean{
  const status=getHttpStatus(error);
  if(status===401||status===403||status===429)return false;
  const msg=(error instanceof Error?error.message:String(error)).toLowerCase();
  return (
    msg.includes('interactions')||
    msg.includes('response_format')||
    msg.includes('unsupported')||
    msg.includes('not implemented')||
    msg.includes('unimplemented')||
    (status===400&&msg.includes('invalid argument'))
  );
}

/**
 * Default server-side Gemini transport using the official @google/genai SDK.
 * Prefers the Interactions API with structured JSON output (response_format)
 * and falls back cleanly to models.generateContent only if the selected model
 * does not support Interactions API structured format.
 */
export const defaultGeminiTransport:GeminiTransport=async({
  apiKey,
  model,
  systemInstruction,
  input,
  responseSchema,
  signal,
})=>{
  const ai=new GoogleGenAI({
    apiKey,
    httpOptions:{
      headers:{'User-Agent':'aistudio-build'},
    },
  });

  const interactionsApi=(ai as unknown as {
    interactions?:{create:(params:Record<string,unknown>)=>Promise<unknown>};
  }).interactions;

  if(interactionsApi&&typeof interactionsApi.create==='function'){
    try{
      const payload:Record<string,unknown>={
        model,
        input,
        store:false,
      };
      if(systemInstruction)payload.system_instruction=systemInstruction;
      if(responseSchema)payload.response_format=responseSchema;

      const interaction=await raceWithSignal(interactionsApi.create(payload),signal);
      const text=extractInteractionText(interaction);
      const usage=normalizeUsage((interaction as {usage?:unknown})?.usage);
      if(text)return {text,usage,api:'interactions'};
    }catch(error){
      if(signal.aborted||!shouldFallbackToGenerateContent(error))throw error;
    }
  }

  const config:Record<string,unknown>={};
  if(systemInstruction)config.systemInstruction=systemInstruction;
  if(responseSchema){
    config.responseMimeType='application/json';
    config.responseJsonSchema=responseSchema;
  }

  const response=await raceWithSignal(
    ai.models.generateContent({
      model,
      contents:input,
      config,
    }),
    signal,
  );

  return {
    text:(response.text??'').trim(),
    usage:normalizeUsage(response.usageMetadata),
    api:'generateContent',
  };
};

function buildSystemInstruction(language:'vi'|'en'):string{
  const langGuide=language==='vi'
    ? 'Viết toàn bộ tiêu đề, tóm tắt, lời kể, lời thoại và mô tả twist bằng tiếng Việt tự nhiên, đời thường, giàu điện ảnh như biên kịch phim ngắn Việt Nam; tuyệt đối không dịch máy từ tiếng Anh.'
    : 'Write all titles, premise, narration, dialogue, and twist explanations in crisp, natural, cinematic English suited for vertical short films.';

  return [
    'Bạn là biên kịch kiêm đạo diễn storyboard phim hoạt hình ngắn dọc 9:16 chuyên nghiệp cho hệ thống TWIST FACTORY.',
    langGuide,
    'YÊU CẦU KỂ CHUYỆN BẮT BUỘC:',
    '1. Cảnh mở đầu (scene đầu tiên) phải có beat="hook", tạo tò mò ngay trong 3 giây đầu.',
    '2. Nhân vật chính nhất quán, có mục tiêu rõ ràng (goal) và một bí ẩn trung tâm (mystery).',
    '3. Xây dựng 2 đến 3 cú twist liên kết nhân quả, xuất hiện theo đúng thứ tự thời gian; mỗi cú twist phải có manh mối cài sẵn ở các cảnh trước đó (clueScenes).',
    '4. Cấm tuyệt đối các mô-típ sáo rỗng: "tất cả chỉ là giấc mơ", "nhân vật chính đã chết ngẫu nhiên", "sự kiện siêu nhiên không lời giải quyết mọi việc", hoặc "nhân vật không liên quan đột ngột thành thủ phạm".',
    '5. Cảnh cuối phải có beat="ending", giải đáp gọn gàng và khiến người xem phải suy nghĩ lại về những cảnh đầu.',
    '6. Ưu tiên kể chuyện bằng hình ảnh, động tác và đạo cụ; mỗi cảnh chỉ nên có 1–2 câu kể/thoại ngắn gọn, đắt giá.',
    'QUY TẮC TÀI NGUYÊN & SCHEMA (CHỈ ĐƯỢC DÙNG GIÁ TRỊ HỢP LỆ):',
    `- locations: ${locations.join(', ')}`,
    `- people (character IDs): ${people.join(', ')}`,
    `- actions: ${actions.join(', ')}`,
    `- expressions: ${emotions.join(', ')}`,
    `- props: ${props.join(', ')}`,
    `- shots: ${shots.join(', ')}`,
    `- moves: ${moves.join(', ')}`,
    `- sounds: ${sounds.join(', ')}`,
    '- light: night, day, neon, flicker, window, phone; weather: clear, rain, fog; music: tense, soft, none; transition: cut, flash, fade.',
    '- beat: hook, setup, escalation, reveal, ending.',
    '- Mỗi cảnh có id duy nhất dạng scene-1, scene-2...; tọa độ actor x từ 100 đến 430; prop x từ 65 đến 475, prop y từ 420 đến 560.',
    '- Trả về DUY NHẤT một JSON object hợp lệ khớp hoàn toàn schema, không kèm lời giải thích bên ngoài.',
  ].join('\n');
}

function buildUserPrompt(request:Request,recent:string[],variation:string,feedback:string):string{
  const sceneRange=request.seconds===30?'4 đến 5':'6 đến 7';
  const wordBudget=Math.round(request.seconds*2.3);
  const spec={
    genre:request.genre,
    language:request.language,
    targetDurationSeconds:request.seconds,
    recommendedScenes:sceneRange,
    style:request.style,
    voice:request.voice,
    subtitleStyle:request.subtitleStyle,
    idea:request.idea.trim()||'Tự sáng tạo một ý tưởng hoàn toàn mới, bất ngờ và giàu hình ảnh.',
    avoidRecentTitles:recent.slice(-8),
    variationSeed:variation,
    approxSpokenWords:wordBudget,
  };
  return [
    'Hãy sáng tác một kịch bản storyboard phim ngắn nguyên bản theo thông số sau:',
    JSON.stringify(spec,null,2),
    `BẮT BUỘC: Tạo ${sceneRange} cảnh. Tổng thời lượng (tổng trường seconds của tất cả các cảnh) phải nằm trong phạm vi ±4 giây so với ${request.seconds} giây.`,
    'BẮT BUỘC: scene đầu tiên có beat="hook" kèm narration hoặc dialogue; scene cuối có beat="ending"; tối thiểu 2 cú twist theo đúng thứ tự thời gian, mỗi twist có clueScenes đều xuất hiện trước cảnh twist.',
    feedback?`\nSỬA LỖI TỪ LẦN TRƯỚC (chỉ trả lại JSON đã sửa hoàn chỉnh):\n${feedback}`:'',
  ].filter(Boolean).join('\n\n');
}

export function validateGeneratedStory(raw:unknown,request:Request,recent:string[]=[]):{story:Story;warnings:string[]}{
  if(!raw||typeof raw!=='object'||Array.isArray(raw)){
    throw new GeminiProviderError('Phản hồi từ Gemini không phải đối tượng JSON kịch bản hợp lệ.','validation');
  }
  const merged={
    ...(raw as Record<string,unknown>),
    language:request.language,
    genre:request.genre,
    style:request.style,
    voice:request.voice,
    subtitleStyle:request.subtitleStyle,
  };
  let candidate:Story;
  try{
    candidate=validateStory(merged,true);
  }catch(error){
    const detail=error instanceof z.ZodError
      ? error.issues.slice(0,5).map(i=>`${i.path.join('.')||'root'}: ${i.message}`).join('; ')
      : error instanceof Error?error.message:String(error);
    throw new GeminiProviderError('Kịch bản không đạt kiểm tra schema/twist: '+detail,'validation');
  }

  const totalSeconds=candidate.scenes.reduce((sum,scene)=>sum+scene.seconds,0);
  if(Math.abs(totalSeconds-request.seconds)>5){
    throw new GeminiProviderError(
      `Tổng thời lượng các cảnh là ${totalSeconds.toFixed(1)} giây, lệch quá 5 giây so với mục tiêu ${request.seconds} giây.`,
      'validation',
    );
  }

  const minScenes=request.seconds===30?4:5;
  const maxScenes=request.seconds===30?6:8;
  if(candidate.scenes.length<minScenes||candidate.scenes.length>maxScenes){
    throw new GeminiProviderError(
      `Số cảnh (${candidate.scenes.length}) chưa phù hợp với phim ${request.seconds} giây (cần khoảng ${request.seconds===30?'4–5':'6–7'} cảnh).`,
      'validation',
    );
  }

  if(!candidate.scenes[0].narration.trim()&&!candidate.scenes[0].dialogue.length){
    throw new GeminiProviderError('Cảnh mở đầu (hook) cần có ít nhất một câu kể hoặc lời thoại.','validation');
  }

  if(candidate.scenes.filter(s=>s.actors.length>0).length<Math.ceil(candidate.scenes.length/2)){
    throw new GeminiProviderError('Phần lớn các cảnh phải có nhân vật và hành động rõ ràng.','validation');
  }

  if(recent.some(item=>item.toLocaleLowerCase().startsWith(candidate.title.toLocaleLowerCase()+' ·'))){
    throw new GeminiProviderError('Tên phim bị trùng với một tập vừa sản xuất gần đây.','validation');
  }

  const warnings:string[]=[];
  const idealMin=request.seconds===30?4:6;
  const idealMax=request.seconds===30?5:7;
  if(candidate.scenes.length<idealMin||candidate.scenes.length>idealMax){
    warnings.push(`Kịch bản có ${candidate.scenes.length} cảnh (khuyến nghị ${idealMin}–${idealMax} cảnh cho thời lượng ${request.seconds} giây).`);
  }
  if(candidate.scenes.some(s=>!s.visual.trim())){
    warnings.push('Một số cảnh chưa có mô tả hình ảnh chi tiết.');
  }

  return {story:candidate,warnings};
}

export async function checkGemini(options?:{
  model?:string;
  apiKey?:string;
  probe?:boolean;
  signal?:AbortSignal;
  timeoutMs?:number;
  transport?:GeminiTransport;
}):Promise<GeminiCheckResult>{
  const model=resolveGeminiModel(options?.model);
  const apiKey=getGeminiApiKey(options?.apiKey);
  if(!apiKey){
    return {
      ready:false,
      configured:false,
      verified:false,
      status:'missing_key',
      model,
      detail:'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Thêm khóa trong Settings → Secrets (AI Studio) hoặc tệp .env cục bộ.',
    };
  }
  if(!options?.probe){
    return {
      ready:true,
      configured:true,
      verified:false,
      status:'unverified',
      model,
      detail:`Đã phát hiện GEMINI_API_KEY cho model ${model}. Bấm "Kiểm tra kết nối Gemini" để xác minh.`,
    };
  }

  const transport=options.transport??defaultGeminiTransport;
  const timeout=createTimeoutController(options.timeoutMs??25_000,options.signal);
  const checkedAt=new Date().toISOString();

  try{
    const response=await transport({
      apiKey,
      model,
      input:'Trả lời đúng một từ: OK',
      signal:timeout.signal,
    });
    if(!response.text.trim()){
      return {
        ready:false,
        configured:true,
        verified:false,
        status:'error',
        model,
        checkedAt,
        usage:response.usage,
        detail:'Gemini trả về phản hồi rỗng khi kiểm tra kết nối.',
      };
    }
    return {
      ready:true,
      configured:true,
      verified:true,
      status:'verified',
      model,
      checkedAt,
      usage:response.usage,
      detail:`Kết nối Gemini thành công với model ${model}.`,
    };
  }catch(error){
    const classified=classifyGeminiError(error,model,options.signal);
    const status:GeminiHealthStatus=
      classified.code==='rate_limited'||classified.code==='model_unavailable'||classified.code==='missing_key'
        ? classified.code
        : 'error';
    return {
      ready:false,
      configured:true,
      verified:false,
      status,
      model,
      checkedAt,
      detail:classified.message,
    };
  }finally{
    timeout.cleanup();
  }
}

export async function writeStoryGemini(
  request:Request,
  options?:{
    model?:string;
    apiKey?:string;
    recent?:string[];
    variation?:string;
    signal?:AbortSignal;
    cacheDir?:string;
    bypassCache?:boolean;
    timeoutMs?:number;
    transport?:GeminiTransport;
  },
):Promise<GeneratedStoryResult>{
  const model=resolveGeminiModel(options?.model);
  const apiKey=getGeminiApiKey(options?.apiKey);
  const recent=options?.recent??[];
  const variation=options?.variation??'draft';
  const cacheBase=options?.cacheDir??join(dataDir,'ai-cache');
  const cacheKey=createHash('sha256')
    .update(JSON.stringify({
      version:GEMINI_PROMPT_VERSION,
      model,
      genre:request.genre,
      language:request.language,
      seconds:request.seconds,
      style:request.style,
      voice:request.voice,
      subtitleStyle:request.subtitleStyle,
      idea:request.idea.trim(),
      recent,
      variation,
    }))
    .digest('hex');
  const cachePath=join(cacheBase,cacheKey+'.json');

  if(!options?.bypassCache){
    const cached=await loadJson<Story|null>(cachePath,null).catch(()=>null);
    if(cached){
      try{
        const validated=validateGeneratedStory(cached,request,[]);
        return {
          story:validated.story,
          model,
          cached:true,
          attempts:0,
          quality:assess(validated.story),
          warnings:validated.warnings,
        };
      }catch{
        // Ignore stale/corrupt cache entry and regenerate cleanly
      }
    }
  }

  if(!apiKey){
    throw new GeminiProviderError(
      'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Hãy thêm khóa trong Settings → Secrets (AI Studio) hoặc tệp .env cục bộ.',
      'missing_key',
    );
  }

  const transport=options?.transport??defaultGeminiTransport;
  const timeoutMs=options?.timeoutMs??DEFAULT_GEMINI_TIMEOUT_MS;
  const systemInstruction=buildSystemInstruction(request.language);

  let feedback='';
  let totalUsage:GeminiUsage|undefined;

  // Initial generation + maximum 1 automatic repair attempt (total max 2 calls)
  for(let attempt=1;attempt<=2;attempt++){
    if(options?.signal?.aborted){
      throw new GeminiProviderError('Đã hủy yêu cầu tạo kịch bản Gemini.','canceled');
    }
    const timeout=createTimeoutController(timeoutMs,options?.signal);

    let response:GeminiCallResponse;
    try{
      response=await transport({
        apiKey,
        model,
        systemInstruction,
        input:buildUserPrompt(request,recent,variation,feedback),
        responseSchema:canonicalSchema,
        signal:timeout.signal,
      });
    }catch(error){
      throw classifyGeminiError(error,model,options?.signal);
    }finally{
      timeout.cleanup();
    }

    totalUsage=mergeUsage(totalUsage,response.usage);

    try{
      const jsonText=extractJsonText(response.text);
      if(!jsonText)throw new GeminiProviderError('Gemini trả về phản hồi rỗng.','validation');
      let parsed:unknown;
      try{
        parsed=JSON.parse(jsonText);
      }catch(parseError){
        throw new GeminiProviderError(
          'JSON không hợp lệ: '+(parseError instanceof Error?parseError.message:String(parseError)),
          'validation',
        );
      }
      const validated=validateGeneratedStory(parsed,request,recent);
      await saveJson(cachePath,validated.story);
      return {
        story:validated.story,
        model,
        cached:false,
        attempts:attempt,
        usage:totalUsage,
        quality:assess(validated.story),
        warnings:validated.warnings,
      };
    }catch(error){
      const detail=error instanceof Error?error.message:String(error);
      if(attempt>=2){
        throw new GeminiProviderError(
          'Gemini chưa tạo được kịch bản hợp lệ sau 1 lần tự sửa: '+detail,
          'validation',
        );
      }
      feedback=detail.slice(0,700);
    }
  }

  throw new GeminiProviderError('Không thể tạo kịch bản từ Gemini.','error');
}

export async function generateStoryDraft(
  request:Request,
  options?:Parameters<typeof writeStoryGemini>[1],
):Promise<GeneratedStoryResult>{
  return writeStoryGemini(request,options);
}

export interface StoryProvider {
  check:(model?:string,probe?:boolean,signal?:AbortSignal)=>Promise<GeminiCheckResult>;
  write:(
    request:Request,
    model:string,
    recent:string[],
    variation:string,
    signal:AbortSignal,
    options?:{bypassCache?:boolean;cacheDir?:string},
  )=>Promise<GeneratedStoryResult>;
}

export const geminiProvider:StoryProvider={
  check:(model,probe=false,signal)=>checkGemini({model,probe,signal}),
  write:(request,model,recent,variation,signal,options)=>
    writeStoryGemini(request,{
      model,
      recent,
      variation,
      signal,
      bypassCache:options?.bypassCache,
      cacheDir:options?.cacheDir,
    }),
};

const inferLocation=(text:string,fallback:Scene['location']):Scene['location']=>{
  const t=text.toLowerCase();
  const names:[RegExp,Scene['location']][]=[
    [/bến xe|nhà ga|platform|train station/,'station'],
    [/cầu thang|stairs/,'stairs'],
    [/phòng giám sát|control room/,'security'],
    [/thang máy|elevator/,'elevator'],
    [/sân thượng|rooftop/,'rooftop'],
    [/trường|lớp học|school/,'school'],
    [/hành lang|hallway/,'hallway'],
    [/phòng ngủ|bedroom/,'bedroom'],
    [/văn phòng|office/,'office'],
    [/nhà kho|warehouse/,'warehouse'],
    [/đường phố|street/,'street'],
    [/căn hộ|apartment/,'apartment'],
  ];
  return names.find(([pattern])=>pattern.test(t))?.[1]??fallback;
};

export function importStory(request:Request,override=false):Story{
  let input=request.script.trim();
  if(!input)throw Error('Hãy dán kịch bản, lời thoại hoặc JSON.');
  input=input.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  if(input.startsWith('{')||input.startsWith('[')){
    const parsed=JSON.parse(input);
    return validateStory(override?{...parsed,voice:request.voice,subtitleStyle:request.subtitleStyle}:parsed);
  }
  const blocks=input.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean);
  const possibleTitle=blocks[0]?.split('\n')[0]??'';
  const hasTitle=/^(?:tựa(?: phim)?|tiêu đề|title)\s*:/i.test(possibleTitle)||blocks.length>2&&blocks[0]===possibleTitle&&possibleTitle.length<75&&!/[.!?…]$/.test(possibleTitle);
  const first=hasTitle?possibleTitle.replace(/^(?:tựa(?: phim)?|tiêu đề|title)\s*:\s*/i,'').trim():'Phim nhập từ kịch bản';
  const locationTitle=hasTitle?blocks[0].slice(possibleTitle.length).trim():'';
  const body=hasTitle?[locationTitle,...blocks.slice(1)].filter(Boolean).join('\n\n'):input;
  let parts=body.split(/\n\s*\n|\n(?=(?:cảnh|scene)\s*\d)/iu).filter(Boolean);
  if(parts.length<2)parts=body.match(/[^.!?…]+(?:[.!?…]+|$)/gu)?.map(x=>x.trim()).filter(Boolean)??[body];
  if(parts.length<2){
    const words=body.split(/\s+/u);
    if(words.length<5)throw Error('Hãy nhập ít nhất hai cảnh hoặc một đoạn kể có từ năm từ.');
    const middle=Math.ceil(words.length/2);
    parts=[words.slice(0,middle).join(' '),words.slice(middle).join(' ')];
  }
  if(parts.length>12){
    const group=Math.ceil(parts.length/10);
    parts=parts.filter((_,i)=>i%group===0).map((_,i)=>parts.slice(i*group,(i+1)*group).join(' '));
  }
  const scriptLength=parts.reduce((n,p)=>n+p.length,0);
  if(scriptLength>5100)throw Error('Kịch bản quá dài. Hãy chia thành từng tập ngắn.');
  const castNames=new Map<string,Scene['actors'][number]['id']>();
  let current:Scene['location']='hallway';
  const scenes=parts.map((p,i)=>{
    current=inferLocation(p,current);
    const dialogue:Scene['dialogue']=[];
    const paragraphs=p.split(/\n/u).filter(line=>!/^\s*(?:cảnh|scene)\s*\d/i.test(line));
    const narration=paragraphs.flatMap(line=>{
      const match=line.match(/^\s*([\p{L}][\p{L} ]{0,20}):\s*(.+)$/u);
      if(!match||dialogue.length>=3||match[2].length>260)return [line.trim()];
      const label=match[1].toLowerCase();
      if(/^(?:lời kể|kể chuyện|narrator)$/.test(label))return [match[2]];
      if(!castNames.has(label))castNames.set(label,people[castNames.size%people.length]);
      dialogue.push({speaker:castNames.get(label)!,text:match[2]});
      return [];
    }).filter(Boolean).join(' ');
    if(narration.length>440)throw Error('Cảnh '+(i+1)+' quá dài. Hãy tách bằng dòng trắng.');
    const action=/điện thoại|tin nhắn|phone|message/i.test(p)?'read-message':/chạy|run/i.test(p)?'run':/mở cửa|open.*door/i.test(p)?'open-door':i%2===0?'walk':'look-right';
    const ids=[...new Set(dialogue.map(x=>x.speaker))];
    const actorIds=ids.length?ids:['student' as const];
    return {
      id:'scene-'+(i+1),
      seconds:Math.max(2,Math.min(17,request.seconds/parts.length)),
      location:current,
      actors:actorIds.map((id,k)=>({id,x:actorIds.length===1?251:154+k*110,expression:i===0?'surprised':'tense',action:ids.length?'talk':action})),
      props:action==='read-message'?[{id:'phone',x:365,y:485}]:action==='open-door'?[{id:'door',x:365,y:490}]:[],
      shot:['close','wide','medium'][i%3],
      move:['dolly-in','track','pan','reveal'][i%4],
      narration,
      dialogue,
      beat:i===0?'hook':i===parts.length-1?'ending':'escalation',
      sounds:action==='read-message'?['ping']:action==='open-door'?['door']:i%2===0?['step']:[],
    };
  });
  return validateStory({
    title:first,
    language:request.language,
    genre:request.genre,
    style:request.style,
    voice:request.voice,
    subtitleStyle:request.subtitleStyle,
    premise:body.trim().slice(0,280),
    scenes,
  });
}
