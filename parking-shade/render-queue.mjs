// Keep one calculation in flight and one latest request waiting. Completed
// frames remain useful while the slider moves within the same map scenario.
export class LatestRenderQueue {
  constructor({send, onFrame, onError}) {
    this.send=send; this.onFrame=onFrame; this.onError=onError;
    this.ready=false; this.busy=false; this.pending=null; this.contextKey=null;
  }
  setReady(){this.ready=true;this.flush();}
  submit(job){this.contextKey=job.contextKey;this.pending=job;this.flush();}
  invalidate(){this.contextKey=null;this.pending=null;}
  flush(){
    if(!this.ready||this.busy||!this.pending)return;
    const job=this.pending;this.pending=null;this.busy=true;this.send(job);
  }
  receive(message){
    this.busy=false;
    if(message.contextKey===this.contextKey){
      if(message.type==='error')this.onError(message);
      else if(message.type==='frame')this.onFrame(message);
    }
    this.flush();
  }
}
