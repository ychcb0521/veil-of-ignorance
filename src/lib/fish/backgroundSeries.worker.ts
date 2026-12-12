import { replayBackground, type BackgroundReplay } from './backgroundSeries';

self.onmessage = ({data}:MessageEvent<BackgroundReplay>)=>{
  try {
    const results=replayBackground(data,(completed,total)=>self.postMessage({completed,total}));
    self.postMessage({results});
  } catch (cause) {
    self.postMessage({error:cause instanceof Error?cause.message:'调查回放失败'});
  }
};
