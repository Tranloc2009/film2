import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

/**
 * Safely parses a local .env file and populates process.env without
 * overwriting variables already provided by the host environment
 * (such as Google AI Studio Secrets or Windows system variables).
 * Never logs secret values.
 */
export function parseEnvText(content){
  const parsed={};
  for(const rawLine of content.split(/\r?\n/)){
    const line=rawLine.trim();
    if(!line||line.startsWith('#'))continue;
    const normalized=line.startsWith('export ')?line.slice(7).trim():line;
    const eq=normalized.indexOf('=');
    if(eq<=0)continue;
    const key=normalized.slice(0,eq).trim();
    if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))continue;
    let value=normalized.slice(eq+1).trim();
    if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'"))){
      const quote=value[0];
      value=value.slice(1,-1);
      if(quote==='"'){
        value=value.replace(/\\n/g,'\n').replace(/\\r/g,'\r').replace(/\\t/g,'\t').replace(/\\"/g,'"').replace(/\\\\/g,'\\');
      }
    }else{
      const hash=value.indexOf(' #');
      if(hash>=0)value=value.slice(0,hash).trim();
    }
    parsed[key]=value;
  }
  return parsed;
}

export function loadLocalEnv(rootDir,targetEnv=process.env){
  const envPath=join(rootDir,'.env');
  if(!existsSync(envPath))return {loaded:false,keys:[]};
  const content=readFileSync(envPath,'utf8');
  const parsed=parseEnvText(content);
  const loadedKeys=[];
  for(const [key,value] of Object.entries(parsed)){
    if(targetEnv[key]===undefined||targetEnv[key]===''){
      targetEnv[key]=value;
      loadedKeys.push(key);
    }
  }
  return {loaded:true,keys:loadedKeys};
}
