import {ShadowEngine} from './shadow-engine.mjs';
let engine;
self.onmessage=event=>{
  try {
    const m=event.data;
    if(m.type==='init') {
      engine=new ShadowEngine(m.config,new Float32Array(m.surface),new Float32Array(m.terrain),new Float64Array(m.samples),m.volumes);
      self.postMessage({type:'ready'});
    } else if(m.type==='render') {
      const result=engine.render(m);self.postMessage({type:'frame',...result,contextKey:m.contextKey,minute:m.minute,preview:m.preview},[result.raster.buffer,result.stats.buffer]);
    }
  } catch(error) {self.postMessage({type:'error',message:error.message,requestId:event.data.requestId,contextKey:event.data.contextKey});}
};
