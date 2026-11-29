// Physical shadow rays in local grid-east/grid-north/up metres.
// Matches the reference Python engine: 0 clear, 1 blocked, 2 unresolved, 3 horizon.
export class ShadowEngine {
  constructor(config, surface, terrain, samples, volumes) {
    this.config = config; this.surface = surface; this.terrain = terrain;
    this.samples = samples; this.volumes = volumes;
  }
  prepare(azimuth, elevation, scenario) {
    const radians = Math.PI / 180;
    const az = (azimuth - this.config.grid_convergence_deg) * radians, el = elevation * radians;
    this.direction = [Math.cos(el)*Math.sin(az), Math.cos(el)*Math.cos(az), Math.sin(el)];
    this.night = elevation <= 0;
    const horizontal = Math.hypot(this.direction[0], this.direction[1]);
    this.horizontal = horizontal;
    this.dx = this.direction[0]/horizontal; this.dy = this.direction[1]/horizontal;
    this.slope = this.direction[2]/horizontal;
    this.activeVolumes = this.volumes.filter(v => scenario === 0 || v.kind === 'video_supported_trunk').map(v => ({
      bounds:v.bounds, planes:v.planes,
      velocities:v.planes.map(p=>p[0]*this.direction[0]+p[1]*this.direction[1]+p[2]*this.direction[2])
    }));
  }
  volumeHit(x,y,z,v) {
    let lo=0,hi=2000; const p=[x,y,z],d=this.direction,b=v.bounds,eps=1e-10;
    for(let a=0;a<3;a++) {
      if(Math.abs(d[a])<eps) { if(p[a]<b[0][a]||p[a]>b[1][a]) return false; }
      else { const t0=(b[0][a]-p[a])/d[a],t1=(b[1][a]-p[a])/d[a];
        lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));if(hi<=lo)return false; }
    }
    for(let i=0;i<v.planes.length;i++) {
      const q=v.planes[i],h=q[0]*x+q[1]*y+q[2]*z+q[3],u=v.velocities[i];
      if(Math.abs(u)<eps) {if(h>eps)return false;}
      else if(u<0)lo=Math.max(lo,-h/u);else hi=Math.min(hi,-h/u);
      if(hi-lo<=1e-8)return false;
    }
    return hi-lo>1e-8;
  }
  trace(x,y,z) {
    if(this.night)return 3;
    if(!Number.isFinite(z))return 2;
    const s=this.config.surface,grid=this.surface;
    let unknown=false,context=0;
    const firstcol=Math.floor((x-s.left)/s.resolution),firstrow=Math.floor((s.top-y)/s.resolution);
    if(firstcol<0||firstcol>=s.width||firstrow<0||firstrow>=s.height)context=2;
    else if(this.horizontal<1e-10) {
      const h=grid[firstrow*s.width+firstcol];context=Number.isNaN(h)?2:(h>z+.15?1:0);
    } else {
      const maxDistance=Math.hypot(s.width*s.resolution,s.height*s.resolution)+.5;
      context=2;
      for(let distance=0;distance<=maxDistance+.5;distance+=.5) {
        const rayz=z+distance*this.slope;
        if(rayz>s.height_bound+.15) {context=unknown?2:0;break;}
        const col=Math.floor((x+distance*this.dx-s.left)/s.resolution);
        const row=Math.floor((s.top-y-distance*this.dy)/s.resolution);
        if(row<0||row>=s.height||col<0||col>=s.width)break;
        const height=grid[row*s.width+col];
        if(Number.isNaN(height))unknown=true;
        else if(height>rayz+.15) {context=1;break;}
      }
    }
    if(context===1)return 1;
    for(const volume of this.activeVolumes)if(this.volumeHit(x,y,z,volume))return 1;
    return context;
  }
  render({azimuth,elevation,scenario=0,receiverHeight=1.5,stride=2,requestId}) {
    const started=performance.now();this.prepare(azimuth,elevation,scenario);
    const m=this.config.map,w=Math.ceil(m.width/stride),h=Math.ceil(m.height/stride);
    const raster=new Uint8Array(w*h);
    for(let r=0;r<h;r++)for(let c=0;c<w;c++) {
      const sourceR=Math.min(m.height-1,r*stride+(stride-1)/2);
      const sourceC=Math.min(m.width-1,c*stride+(stride-1)/2);
      const r0=Math.floor(sourceR),c0=Math.floor(sourceC),r1=Math.min(m.height-1,r0+1),c1=Math.min(m.width-1,c0+1),fr=sourceR-r0,fc=sourceC-c0;
      const z=(1-fr)*((1-fc)*this.terrain[r0*m.width+c0]+fc*this.terrain[r0*m.width+c1])+fr*((1-fc)*this.terrain[r1*m.width+c0]+fc*this.terrain[r1*m.width+c1]);
      const x=m.left+(sourceC+.5)*m.resolution,y=m.top-(sourceR+.5)*m.resolution;
      raster[r*w+c]=this.trace(x,y,z+receiverHeight);
    }
    const n=this.config.spots.length,counts=this.config.spot_sample_counts;
    const blocked=new Uint32Array(n),known=new Uint32Array(n),stats=new Float32Array(n*2);
    // Spot statistics always refer to the 1.5 m receiver, regardless of map plane.
    for(let i=0;i<this.samples.length;i+=4) {
      const g=this.samples[i+3],v=this.trace(this.samples[i],this.samples[i+1],this.samples[i+2]+1.5);
      if(v<2)known[g]++;if(v===1)blocked[g]++;
    }
    for(let i=0;i<n;i++){stats[2*i]=this.night?NaN:blocked[i]/counts[i];stats[2*i+1]=known[i]/counts[i];}
    return {requestId,raster,stats,width:w,height:h,elapsedMs:performance.now()-started,azimuth,elevation,scenario,receiverHeight,stride};
  }
}
