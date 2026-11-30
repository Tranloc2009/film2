import {createServer} from 'node:http';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {createReadStream} from 'node:fs';
import {access,mkdir,readdir,stat,writeFile} from 'node:fs/promises';
import {extname,join,resolve,sep} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {loadLocalEnv} from '../launch/env.mjs';
import {root,dataDir,defaultOutput} from './io.ts';

// Load local .env safely before reading GEMINI_API_KEY / GEMINI_MODEL.
// Host environment variables (e.g., Google AI Studio Secrets) always take precedence.
loadLocalEnv(root,process.env);

import {
  actionJob,
  backupList,
  changeSettings,
  closeQueue,
  createBackup,
  enqueue,
  findJob,
  generateDraft,
  health,
  importsDir,
  packaged,
  queueView,
  restoreBackup,
  resumeStartup,
  revise,
  setPause,
  verifyAI,
} from './queue.ts';
import {GeminiProviderError,promptTemplate,requestSchema} from './story.ts';
import {decodeWav} from './voice.ts';
import {maxBackgroundBytes,storeBackground} from './background.ts';

const devPreview=process.argv.includes('--dev');
const port=Number(process.env.TWIST_PORT??(devPreview?3000:4177));
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Cổng Studio không hợp lệ.');
const host=devPreview?'0.0.0.0':'127.0.0.1';
const site='http://127.0.0.1:'+port;
const allowedHosts=new Set(['127.0.0.1:'+port,'localhost:'+port]);
const dist=join(root,'dist');
const files=new Set(['final.mp4','preview.mp4','thumbnail.png','subtitles.srt','script.txt','storyboard.json','metadata.json','licenses.json','quality-report.json']);
const mediaTypes:Record<string,string>={
  '.mp4':'video/mp4',
  '.png':'image/png',
  '.html':'text/html; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.txt':'text/plain; charset=utf-8',
  '.srt':'application/x-subrip; charset=utf-8',
  '.svg':'image/svg+xml',
};

function isAllowedHost(reqHost?:string):boolean{
  if(!reqHost)return false;
  if(allowedHosts.has(reqHost))return true;
  if(devPreview&&/^[a-z0-9-]+\.run\.app$/i.test(reqHost))return true;
  return false;
}

function isAllowedOrigin(origin:string):boolean{
  try{
    const parsed=new URL(origin);
    return isAllowedHost(parsed.host);
  }catch{
    return false;
  }
}

function json(res:ServerResponse,value:unknown,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}

async function body(req:IncomingMessage,max=128000){
  const chunks:Buffer[]=[];
  let length=0;
  for await(const chunk of req){
    length+=chunk.length;
    if(length>max)throw Error('Dữ liệu gửi lên quá lớn.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function requestJSON(req:IncomingMessage){
  const raw=(await body(req)).toString('utf8').trim();
  if(!raw)return {};
  return JSON.parse(raw) as unknown;
}

async function sendFile(req:IncomingMessage,res:ServerResponse,path:string,download=false){
  const info=await stat(path).catch(()=>undefined);
  if(!info?.isFile())return json(res,{error:'Không tìm thấy tệp.'},404);
  const mime=mediaTypes[extname(path)]??'application/octet-stream';
  const disposition=download?{'Content-Disposition':'attachment; filename="'+path.split(sep).at(-1)+'"'}:{};
  const range=typeof req.headers.range==='string'&&mime==='video/mp4'?req.headers.range.match(/^bytes=(\d*)-(\d*)$/):null;
  if(range){
    const start=range[1]?Number(range[1]):Math.max(0,info.size-Number(range[2]));
    const end=range[1]&&range[2]?Math.min(Number(range[2]),info.size-1):info.size-1;
    if(start>=info.size||end<start){res.writeHead(416,{'Content-Range':'bytes */'+info.size});res.end();return;}
    res.writeHead(206,{'Content-Type':mime,'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+info.size,'Content-Length':end-start+1,...disposition});
    if(req.method==='HEAD'){res.end();return;}
    const stream=createReadStream(path,{start,end});
    stream.on('error',()=>res.destroy());
    res.on('close',()=>stream.destroy());
    stream.pipe(res);
    return;
  }
  res.writeHead(200,{'Content-Type':mime,'Content-Length':info.size,...disposition});
  if(req.method==='HEAD'){res.end();return;}
  const stream=createReadStream(path);
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
}

async function diskUsage(){
  const state=queueView();
  const dirs=new Set([
    ...state.jobs.filter(j=>j.status==='completed').map(j=>j.dir),
    ...['episode-0001','episode-0002'].map(id=>join(defaultOutput,id)),
  ]);
  let bytes=0;
  for(const dir of dirs){
    const entries=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
    for(const entry of entries){
      if(entry.isFile()&&files.has(entry.name)){
        bytes+=(await stat(join(dir,entry.name)).catch(()=>undefined))?.size??0;
      }
    }
  }
  return bytes;
}

const jobAction=z.object({action:z.enum(['cancel','retry','skip','approve'])});
const settingsInput=z.object({
  model:z.string().max(90).regex(/^[a-zA-Z0-9_./:-]*$/).optional(),
  language:z.enum(['vi','en']).optional(),
  outputDir:z.string().min(1).max(240).optional(),
  onboarded:z.boolean().optional(),
});
const revisionInput=z.object({
  script:z.string().max(65000).optional(),
  voice:z.enum(['narrator','bright','low']).optional(),
  preview:z.boolean().optional(),
});
const generateStoryInput=requestSchema.extend({
  bypassCache:z.boolean().optional().default(false),
});
const jobCreateInput=requestSchema.extend({
  approvedFromGemini:z.boolean().optional().default(false),
});

function errorStatus(error:unknown):number{
  if(error instanceof GeminiProviderError){
    if(error.code==='missing_key')return 503;
    if(error.code==='rate_limited')return 429;
    if(error.code==='model_unavailable')return 404;
    if(error.code==='timeout')return 504;
    if(error.code==='canceled')return 499;
    if(error.httpStatus&&error.httpStatus>=400&&error.httpStatus<600)return error.httpStatus;
    return 400;
  }
  return 400;
}

let viteServer:Awaited<ReturnType<typeof import('vite')['createServer']>>|undefined;
const hasDist=await access(join(dist,'index.html')).then(()=>true,()=>false);
if(!hasDist){
  if(devPreview){
    const {createServer:createVite}=await import('vite');
    viteServer=await createVite({
      root,
      server:{middlewareMode:true,hmr:false},
      appType:'spa',
    });
  }else{
    throw Error('Chưa có giao diện Studio. Chạy Setup-Studio.cmd.');
  }
}

const server=createServer(async(req,res)=>{
  try{
    if(!isAllowedHost(req.headers.host))return json(res,{error:'Studio chỉ mở trên máy này.'},403);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    if(!devPreview){
      res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; media-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
    }
    const method=req.method;
    const url=new URL(req.url??'/',site);
    if(method==='POST'){
      if(req.headers.origin&&!isAllowedOrigin(req.headers.origin))return json(res,{error:'Nguồn yêu cầu không hợp lệ.'},403);
      if(!devPreview&&req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'){
        return json(res,{error:'Hành động phải đến từ Studio.'},403);
      }
    }
    if(method==='GET'&&url.pathname==='/api/identity')return json(res,{name:'Twist Factory',project:root});
    if(method==='POST'&&url.pathname==='/api/shutdown'){
      const token=process.env.TWIST_LAUNCHER_TOKEN;
      if(!token||req.headers['x-studio-launcher']!==token)return json(res,{error:'Cần khởi chạy bằng launcher.'},403);
      json(res,{ok:true});
      void shutdown();
      return;
    }
    if(method==='GET'&&url.pathname==='/api/state'){
      const [service,examples,bytes]=await Promise.all([health(),packaged(),diskUsage()]);
      return json(res,{...queueView(),health:service,examples,bytes});
    }
    if(method==='GET'&&url.pathname==='/api/backups')return json(res,await backupList());
    if(method==='POST'&&url.pathname==='/api/backups')return json(res,await createBackup(),201);
    if(method==='POST'&&url.pathname==='/api/restore'){
      const restore=z.object({id:z.uuid()}).parse(await requestJSON(req));
      return json(res,await restoreBackup(restore.id));
    }
    if(method==='GET'&&url.pathname==='/api/prompt')return json(res,{template:promptTemplate});
    if(method==='POST'&&url.pathname==='/api/gemini-check'){
      const abort=new AbortController();
      req.once('close',()=>{if(!res.writableEnded)abort.abort();});
      return json(res,await verifyAI(abort.signal));
    }
    if(method==='POST'&&url.pathname==='/api/story/generate'){
      const abort=new AbortController();
      req.once('close',()=>{if(!res.writableEnded)abort.abort();});
      const parsed=generateStoryInput.parse(await requestJSON(req));
      const {bypassCache,...storyReq}=parsed;
      const draft=await generateDraft(storyReq,{bypassCache,signal:abort.signal});
      return json(res,draft,200);
    }
    if(method==='POST'&&url.pathname==='/api/jobs'){
      const parsed=jobCreateInput.parse(await requestJSON(req));
      const {approvedFromGemini,...jobReq}=parsed;
      return json(res,{ids:await enqueue(jobReq,{approvedFromGemini})},201);
    }
    if(method==='POST'&&url.pathname==='/api/settings'){
      await changeSettings(settingsInput.parse(await requestJSON(req)));
      return json(res,{ok:true});
    }
    if(method==='POST'&&url.pathname==='/api/pause'){
      const update=z.object({paused:z.boolean()}).parse(await requestJSON(req));
      await setPause(update.paused);
      return json(res,{ok:true});
    }
    if(method==='POST'&&url.pathname==='/api/background'){
      const mime=req.headers['content-type']??'';
      return json(res,{id:await storeBackground(await body(req,maxBackgroundBytes),mime)},201);
    }
    if(method==='POST'&&url.pathname==='/api/audio'){
      const buffer=await body(req,8*1024*1024);
      decodeWav(buffer);
      const id=randomUUID();
      await mkdir(importsDir,{recursive:true});
      await writeFile(join(importsDir,id+'.wav'),buffer);
      return json(res,{id},201);
    }
    const jobRoute=url.pathname.match(/^\/api\/jobs\/([a-z0-9-]{10,40})\/(action|revision|folder)$/);
    if(method==='POST'&&jobRoute){
      const [,id,route]=jobRoute;
      if(route==='action'){
        const input=jobAction.parse(await requestJSON(req));
        await actionJob(id,input.action);
        return json(res,{ok:true});
      }
      if(route==='revision')return json(res,{ids:await revise(id,revisionInput.parse(await requestJSON(req)))},201);
      const dir=findJob(id)?.dir??(/^episode-000[12]$/.test(id)?join(defaultOutput,id):undefined);
      if(!dir)throw Error('Không tìm thấy thư mục phim.');
      await access(dir);
      const explorer=spawn(join(process.env.SystemRoot??'C:\\Windows','explorer.exe'),[dir],{detached:true,windowsHide:true,stdio:'ignore'});
      explorer.on('error',console.error);
      explorer.unref();
      return json(res,{ok:true});
    }
    const media=url.pathname.match(/^\/media\/([a-z0-9-]{10,40})\/([a-z0-9.-]+)$/);
    if((method==='GET'||method==='HEAD')&&media){
      const [,id,file]=media;
      const job=findJob(id);
      const dir=job?.status==='completed'?job.dir:!job&&/^episode-000[12]$/.test(id)?join(defaultOutput,id):undefined;
      if(!dir||!files.has(file))return json(res,{error:'Không tìm thấy tệp.'},404);
      return await sendFile(req,res,join(dir,file),url.searchParams.has('download'));
    }
    if(url.pathname.startsWith('/api/'))return json(res,{error:'Không có chức năng này.'},404);
    if(viteServer){
      viteServer.middlewares(req,res,()=>{
        if(!res.headersSent)json(res,{error:'Không tìm thấy trang.'},404);
      });
      return;
    }
    if(method==='GET'||method==='HEAD'){
      const asset=resolve(dist,'.'+url.pathname);
      if(url.pathname.startsWith('/assets/')&&asset.startsWith(dist+sep))return await sendFile(req,res,asset);
      return await sendFile(req,res,join(dist,'index.html'));
    }
    return json(res,{error:'Yêu cầu không hợp lệ.'},405);
  }catch(error){
    if(res.headersSent){res.end();return;}
    const detail=error instanceof z.ZodError
      ? error.issues.slice(0,3).map(i=>i.path.join('.')+' · '+i.message).join(' / ')
      : error instanceof Error?error.message:String(error);
    const code=error instanceof GeminiProviderError?error.code:undefined;
    json(res,{error:detail,...(code?{code}:{})},errorStatus(error));
  }
});

await mkdir(dataDir,{recursive:true});
server.on('error',error=>{console.error(error.message);process.exitCode=1;});
server.listen(port,host,()=>{resumeStartup();console.log('TWIST FACTORY '+site);});
async function shutdown(){
  server.close();
  if(viteServer)await viteServer.close().catch(()=>{});
  await closeQueue();
  process.exit(0);
}
process.once('SIGINT',()=>void shutdown());
process.once('SIGTERM',()=>void shutdown());
if(process.platform==='win32')process.once('SIGBREAK',()=>void shutdown());
