import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {verifyStandaloneBuild} from './verify_standalone_env.mjs';
try{verifyStandaloneBuild();}catch(error){console.error(error.message);process.exit(2);}
const install=()=>{
  const result=spawnSync('bun',['install','--frozen-lockfile'],{stdio:'inherit',env:process.env});
  if(result.error){console.error('Bun is unavailable; install was not completed.');process.exit(2);}
  return result.status??1;
};
// 2026-12-07 Vercel 构建缓存里的 node_modules 曾缺 @lovable.dev/mcp-js 下嵌套 esbuild 的入口文件，
// bun 认为已安装而跳过，vite 读配置即失败（1027–1031 连续 6 秒失败）。安装后核对入口，缺了就清空依赖重装。
const brokenPackages=()=>['node_modules/esbuild','node_modules/@lovable.dev/mcp-js/node_modules/esbuild'].filter(dir=>{
  if(!existsSync(dir))return false;
  try{const main=JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).main;return typeof main!=='string'||!existsSync(join(dir,main));}
  catch{return true;}
});
let status=install();
const broken=status===0?brokenPackages():[];
if(broken.length){
  console.warn('Cached dependencies are incomplete ('+broken.join(', ')+'); reinstalling from a clean node_modules.');
  rmSync('node_modules',{recursive:true,force:true});
  status=install();
  if(status===0&&brokenPackages().length){console.error('Dependencies are still incomplete after a clean install.');process.exit(1);}
}
process.exit(status);
