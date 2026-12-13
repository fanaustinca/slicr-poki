// Every glass cube on screen (board, tray, dragged piece, ghosts) is one instance of this shader.
// The inside of each block is ray-cast in the fragment shader: that gives real depth, back edges and liquid fills without a transmission pass.
import * as THREE from 'three';
import { NOISE, ENV } from './glsl.js';

export const LOOK = { glass: 0, jelly: 1, liquid: 2, galaxy: 3, amber: 4, neon: 5, ice: 6, cracked: 7, bomb: 8, star: 9, bubble: 10, ghost: 11, bad: 12, crystal: 13, lava: 14, soap: 15, clockwork: 16, snowglobe: 17, firework: 18, magma: 19, gear: 20, gift: 21, rocket: 22, sandart: 23, stormglass: 24, glowcap: 25, circuit: 26, northern: 27, hour: 28, storm: 29, spore: 30, flick: 31, frost: 32 };
const MAX = 560;

/** Rounded cube with evenly usable faces, so the shader can also inflate it into a sphere for bubbles. */
function roundedCube(r = 0.12) {
  const g = new THREE.BoxGeometry(1, 1, 1, 10, 10, 10), p = g.attributes.position, n = g.attributes.normal, c = 0.5 - r;
  const steps = [-0.5, -0.492, -0.465, -0.425, -0.38, 0, 0.38, 0.425, 0.465, 0.492, 0.5], at = (v) => steps[Math.round((v + 0.5) * 10)], cl = (v) => Math.max(-c, Math.min(c, v));
  for (let i = 0; i < p.count; i++) { const x = at(p.getX(i)), y = at(p.getY(i)), z = at(p.getZ(i)), ix = cl(x), iy = cl(y), iz = cl(z), l = Math.hypot(x - ix, y - iy, z - iz) || 1, a = (x - ix) / l, b = (y - iy) / l, d = (z - iz) / l; p.setXYZ(i, ix + a * r, iy + b * r, iz + d * r); n.setXYZ(i, a, b, d); }
  return g;
}

const vert = /* glsl */`
attribute vec4 aPos;    // xyz, yaw
attribute vec4 aScale;  // xyz, seed
attribute vec4 aCol;    // rgb, alpha
attribute vec4 aFx;     // look, glow, flash, tilt (10+angle about x, 20+angle about z, 0 none)
uniform float uTime;
centroid varying vec3 vLp, vNL, vRd, vW; varying vec4 vCol, vFx; varying float vSeed, vYaw;
vec2 rot(vec2 p,float a){ float c=cos(a),s=sin(a); return vec2(c*p.x+s*p.y,-s*p.x+c*p.y); }
void main(){
  vec3 p=position, n=normal;
  float look=aFx.x;
  if(abs(look-10.)<.5){ vec3 s=normalize(p); float w=sin(uTime*2.2+aScale.w*40.+s.y*4.)*.018; p=mix(p,s*(.5+w),.93); n=s; }
  if(abs(look-9.)<.5){ float pul=1.+.03*sin(uTime*4.+aScale.w*20.); p*=pul; }
  vLp=p; vNL=n;
  vec3 q=p*aScale.xyz;
  float tl=aFx.w; if(tl>15.) q.xy=rot(q.xy,tl-20.); else if(tl>5.) q.yz=rot(q.yz,tl-10.);
  q.xz=rot(q.xz,aPos.w);
  vec3 w=q+aPos.xyz;
  vW=w;
  vec3 rd=w-cameraPosition; rd.xz=rot(rd.xz,-aPos.w); if(tl>15.) rd.xy=rot(rd.xy,20.-tl); else if(tl>5.) rd.yz=rot(rd.yz,10.-tl);
  vRd=rd/max(aScale.xyz,vec3(.001));
  vCol=aCol; vFx=aFx; vSeed=aScale.w; vYaw=aPos.w;
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;

const frag = /* glsl */`
precision highp float;
uniform float uTime, uSurge, uCaustic; uniform vec3 uAccent;
centroid varying vec3 vLp, vNL, vRd, vW; varying vec4 vCol, vFx; varying float vSeed, vYaw;
${NOISE}${ENV}
vec3 hsv(float h,float s,float v){ return v*mix(vec3(1.),clamp(abs(fract(h+vec3(1.,.6667,.3333))*6.-3.)-1.,0.,1.),s); }
vec3 unyaw(vec3 d){ float c=cos(vYaw),s=sin(vYaw); d.xz=vec2(c*d.x+s*d.z,-s*d.x+c*d.z); return d; }
float edgeOf(vec3 p){ vec3 a=abs(p); float m=max(a.x,max(a.y,a.z)); float mid=a.x+a.y+a.z-m-min(a.x,min(a.y,a.z)); return mid; }
vec2 faceUV(vec3 n,vec3 p){ vec3 a=abs(n); return a.y>=a.x&&a.y>=a.z?p.xz:(a.x>a.z?p.zy:p.xy); }
// a cog seen from its axis: 1 inside the metal
float cog(vec2 p,float R,float teeth,float a){ float r=length(p),an=atan(p.y,p.x)+a; float t=smoothstep(-.35,.35,cos(an*teeth)); float o=smoothstep(.012,-.012,r-R*(.82+.18*t)); float hub=smoothstep(R*.16,R*.22,r); float sp=abs(sin(an*2.5))*r; float win=smoothstep(R*.34,R*.40,r)*smoothstep(R*.68,R*.62,r)*smoothstep(R*.08,R*.13,sp); return o*hub*(1.-win); }
float segd(vec2 p,vec2 a,vec2 b){ vec2 q=p-a,d=b-a; return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.)); }
void main(){
  int look=int(vFx.x+.5); vec3 vL=clamp(vLp,vec3(-.484),vec3(.484));
  vec3 n=normalize(vNL), v=normalize(vRd), col=vCol.rgb; bool skin=look<6||(look>12&&look<19)||(look>22&&look<28);
float sg=uSurge*pow(.5+.5*sin(vW.x*.9-vW.z*.9+vW.y*1.2-uTime*4.5),3.);
  float ndv=clamp(-dot(n,v),0.,1.);
  float fr=pow(1.-ndv,3.);
  vec3 rd=refract(v,n,.78); if(dot(rd,rd)<.1) rd=v;
  // march to the far wall of the block
  vec3 inv=1./(rd+vec3(1e-4)*(step(vec3(0.),rd)*2.-1.));
  vec3 tt=(sign(rd)*.485-vL)*inv; float tx=max(.02,min(tt.x,min(tt.y,tt.z)));
  vec3 pe=vL+rd*tx;
  float back=smoothstep(.33,.475,edgeOf(pe));
  float front=smoothstep(.40,.475,edgeOf(vL));
  vec3 r=unyaw(reflect(v,n)), er=env(r), et=env(unyaw(rd));
  float tc=clamp(-dot(vL,rd),0.,tx); float cd=length(vL+rd*tc);     // closest approach to the centre
  float core=exp(-cd*cd*9.);
  float glow=vFx.y, a=vCol.a;
  vec3 c=vec3(0.); float al=1.;
  float spec=.55;
  // Exactly one of these runs. They stand side by side on purpose: as one long else-if chain they are nested too deep for some phone drivers.
//looks
  if(look==1){            // jelly: thick, soft, with little air bubbles
    float sss=.45+.55*pow(1.-cd,2.);
    float bub=0.; for(int i=0;i<3;i++){ vec3 bp=(vec3(h11(vSeed*91.+float(i)*7.1),h11(vSeed*37.+float(i)*3.3),h11(vSeed*53.+float(i)*5.7))-.5)*.6; bp.y+=sin(uTime*.8+float(i)*2.+vSeed*20.)*.03; float t=dot(bp-vL,rd); float d=length(vL+rd*t-bp); bub+=smoothstep(.07,.055,d)*smoothstep(.03,.06,d); }
    c=col*(sss*1.05)+col*core*.35+bub*.35*col+back*col*.18; al=.86; spec=.42;
  }
  if(look==2){     // liquid: a half-filled tank with a sloshing surface
    vec3 wp=vL; float sl=sin(uTime*.8+vSeed*30.+vW.x*.8)*.03, sz=cos(uTime*.65+vSeed*17.+vW.z*.8)*.03;
    float lv=.17+vFx.z*.12+.008*sin(vL.x*9.+uTime*1.1)+.006*sin(vL.z*11.-uTime*.9);
    float hs=lv+sl*wp.x*2.+sz*wp.z*2., he=lv+sl*pe.x*2.+sz*pe.z*2.;
    float da=wp.y-hs, db=pe.y-he;
    float wet = da<0. ? (db<0.?1.:clamp(da/(da-db),0.,1.)) : (db<0.?clamp(db/(db-da),0.,1.):0.);
    float surf = da*db<0. ? 1. : 0.;
    vec3 sp=mix(wp,pe,clamp(da/(da-db),0.,1.));
    float ring=smoothstep(.40,.47,max(abs(sp.x),abs(sp.z)));
    float line=smoothstep(.022,.0,abs(da));
    float ca=pow(abs(sin(pe.x*9.+uTime*1.1+sin(pe.z*8.+uTime)*1.4)*sin(pe.z*9.-uTime*.9+sin(pe.y*7.)*1.3)),5.);
    float bub=0.; for(int i=0;i<4;i++){ float s=float(i)*3.7+vSeed*60.; float ph=fract(uTime*(.16+.1*h11(s))+h11(s+1.)); vec3 bp=vec3((h11(s+2.)-.5)*.6,-.45+ph*(.45+lv),(h11(s+3.)-.5)*.6); float t=dot(bp-vL,rd); float d=length(vL+rd*t-bp); bub+=smoothstep(.04,.025,d)*step(0.,t)*step(t,tx); }
    c=col*(.22+.70*wet)+col*ca*.10*wet+surf*col*.16+surf*ring*col*.14+line*col*.38+bub*(col*.5+.12)*.30+back*col*.20;
    al=.62+.30*wet+surf*.06; spec=.24;
  }
  if(look==3){     // galaxy: a window into a tiny nebula
    vec3 q=vL+rd*.25; float neb=0.; float st=0.;
    for(int i=0;i<4;i++){ vec3 s=vL+rd*(.15+float(i)*.28); neb+=vn3(s*3.2+vSeed*30.+vec3(0.,uTime*.07,0.))*.25;
      vec3 g=floor(s*11.+vSeed*50.); float h=h31(g); vec3 f=fract(s*11.+vSeed*50.)-.5; st+=step(.93,h)*smoothstep(.28,.0,length(f))*(.6+.4*sin(uTime*3.+h*90.)); }
    neb=smoothstep(.32,.72,neb);
    c=mix(col*.16,col*1.05,neb)+vec3(.9,.95,1.)*st*1.1+col*core*.35+back*col*.4; al=.82; spec=.5;
  }
  if(look==4){     // amber: resin with swirling grain and a pressed leaf of light
    vec3 s=vL+rd*tx*.45; float sw=vn3(s*vec3(3.,7.,3.)+vSeed*40.+vn3(s*4.)*1.6);
    float vein=smoothstep(.06,.0,abs(sw-.5));
    float mote=0.; for(int i=0;i<3;i++){ vec3 bp=(vec3(h11(vSeed*71.+float(i)*9.1),h11(vSeed*47.+float(i)*4.3),h11(vSeed*23.+float(i)*6.7))-.5)*.65; float t=dot(bp-vL,rd); mote+=smoothstep(.045,.0,length(vL+rd*t-bp)); }
    c=col*(.40+.50*sw+.38*pow(1.-cd,2.))+col*vein*.22+mote*(col+.3)*.5+back*col*.22; al=.84; spec=.5;
  }
  if(look==5){     // neon: dark core, burning edges
    c=col*.10+col*(front*1.5+back*.75)+col*core*.25; al=.5+front*.4; spec=.4;
  }
  if(look==6||look==7){ // ice
    vec3 s=vL+rd*tx*.4; float f=vn3(s*7.+vSeed*30.)*.6+vn3(vL*19.+vSeed*9.)*.4;
    vec3 ic=mix(vec3(.30,.62,.86),vec3(.86,.96,1.),f);
    vec3 an=abs(n); vec2 uv=an.x>an.y&&an.x>an.z?vL.yz:(an.y>an.z?vL.xz:vL.xy);
    float fro=smoothstep(.22,.5,max(abs(uv.x),abs(uv.y))+(vn(uv*15.+vSeed*9.)-.5)*.28);
    c=ic*(.26+.34*f)+fro*.24*vec3(.75,.92,1.)+col*core*.30; al=.80+fro*.16; spec=.5;
    if(look==7){ float w1=abs(fract(atan(uv.y+.06,uv.x-.04)/6.2832*5.+vn(uv*6.+vSeed*7.)*.35+vSeed)-.5); float rr=length(uv-vec2(.04,-.06));
      float ck=smoothstep(.035,.0,(.5-w1)*rr*1.3)+smoothstep(.016,.0,abs(rr-.24-.05*vn(uv*9.+3.))); c=mix(c,vec3(.05,.16,.28),clamp(ck,0.,1.)*.75); c+=fro*.05; }
  }
  if(look==8){     // bomb shell: smoked glass, the live core is a separate mesh
    float pul=.5+.5*sin(uTime*5.+vSeed*9.);
    c=vec3(.035,.04,.055)+vec3(1.,.30,.06)*(core*(.35+.6*pul)+back*.30+front*(.45+.55*pul)); al=.80; spec=.30;
  }
  if(look==9){     // star / prism block
    vec3 rb=hsv(fract(pe.x*.5+pe.y*.4-vW.x*.1+uTime*.15)*.17+.07,.55,1.);
    c=rb*(.42+.42*core)+vec3(1.,.74,.26)*(front*.45+back*.28); al=.86; spec=.6;
  }
  if(look==10){    // bubble: thin film
    float th=fr*2.2+vn(vL.xy*4.+uTime*.35+vSeed*9.)*.9; vec3 film=.5+.5*cos(6.2832*(th+vec3(0.,.33,.62)));
    film=mix(film,vec3(.55,.9,1.),.45);
    float rim=pow(1.-ndv,2.2);
    c=col*(.20+.38*core)+film*rim*1.05+film*.10; al=.34+rim*.5; spec=1.;
  }
  if(look==13){    // frosted crystal: cloudy skin, sharp cleavage planes and a clear heart
    vec3 s=vL+rd*tx*.42; float pl=0.; for(int i=0;i<4;i++){ float f=float(i)+vSeed*13.; vec3 d=normalize(vec3(h11(f*3.1)-.5,h11(f*5.7)-.5,h11(f*9.3)-.5)+.001); float u=dot(s,d)*2.6+h11(f*2.3); float e=abs(fract(u)-.5); pl+=smoothstep(.5,.1,e)*.16+smoothstep(.035,.0,e)*.55; }
    vec2 uv=faceUV(n,vL); float m=max(abs(uv.x),abs(uv.y)); float fr2=smoothstep(.10,.50,m+(vn(uv*13.+vSeed*9.)-.5)*.34);
    float tw=pow(max(0.,sin(h21(floor(uv*15.+vSeed*40.))*40.+uTime*2.2+dot(v,vec3(19.,7.,13.)))),24.)*fr2*smoothstep(.48,.12,length(fract(uv*15.+vSeed*40.)-.5));
    c=col*(.36+.42*core+pl*.62)+et*col*.16+mix(col,vec3(.80,.93,1.),.28)*fr2*.26+back*col*.30+tw*vec3(.8,.92,1.)*.8; al=.72+.2*fr2; spec=.8;
  }
  if(look==14){    // molten lava glass: a lava lamp inside a cooling, cracked shell
    float bl=0.; for(int i=0;i<4;i++){ float f=float(i)*2.7+vSeed*30.; vec3 bp=vec3(sin(uTime*.5+f)*.20,sin(uTime*(.35+.1*h11(f))+f*1.7)*.30,cos(uTime*.43+f*1.3)*.20); float t=dot(bp-vL,rd); float d=length(vL+rd*t-bp); float R=.13+.08*h11(f+4.); bl+=exp(-d*d/(R*R)); }
    bl=smoothstep(.45,1.25,bl); float q=vn3(vL*4.2+vSeed*30.+vec3(0.,uTime*.06,0.))*.65+vn3(vL*9.+vSeed*11.)*.35; float ck=smoothstep(.055,.0,abs(q-.5)); float crust=smoothstep(.34,.48,max(abs(vL.x),max(abs(vL.y),abs(vL.z))))*.5;
    vec3 hot=mix(col*1.15,vec3(1.1,.72,.25),.25); c=col*(.16+.30*core)*(1.-.4*crust)+mix(col,hot,bl*.6)*bl*.62+hot*ck*(.42+.16*sin(uTime*2.+vSeed*20.))+back*col*.25; al=.88; spec=.45;
  }
  if(look==15){    // soap bubble: rainbow film sliding over a nearly empty cube
    float th=fr*1.5+vn3(vL*2.3+vec3(uTime*.16,-uTime*.22,vSeed*20.))*2.1+vL.y*.5; float k=fract(th); vec3 A1=vec3(.20,.85,.95),A2=vec3(.35,.95,.45),A3=vec3(1.,.82,.25),A4=vec3(.30,.50,1.); vec3 film=k<.25?mix(A1,A2,k*4.):k<.5?mix(A2,A3,k*4.-1.):k<.75?mix(A3,A4,k*4.-2.):mix(A4,A1,k*4.-3.);
    float rim=pow(1.-ndv,1.6); c=col*(.34+.40*core)+film*(.16+rim*.75)+back*film*.28; al=.46+rim*.4; spec=1.;
  }
  if(look==16){    // clockwork: one big cog turning inside tinted glass
    c=col*(.20+.16*core)+back*col*.42+front*col*.12; al=.74; float dr=step(.5,fract(floor(vW.x+.5)*.5+floor(vW.z+.5)*.5))*2.-1.;
    float t2=(-.30-vL.y)*inv.y; if(t2>0.&&t2<tx){ vec3 p=vL+rd*t2; float g=cog(p.xz-vec2(.10,-.10),.25,7.,-uTime*.9*dr); c=mix(c,col*.50+vec3(.10,.07,.03),g); }
    float t1=(.16-vL.y)*inv.y; if(t1>0.&&t1<tx){ vec3 p=vL+rd*t1; float g=cog(p.xz,.40,8.,uTime*.55*dr); float sh=.80+.22*dot(normalize(p.xz+.0001),vec2(.6,-.8)); c=mix(c,mix(col,vec3(1.,.78,.40),.22)*sh*1.02,g); al=max(al,g*.95); } spec=.7;
  }
  if(look==17){    // snow globe: flakes drifting onto a little drift, and a dusting of snow on one corner
    c=col*(.46+.46*core)+back*col*.35; al=.88;
    vec3 ep=pe; float he=-.34+.04*sin(ep.x*7.+vSeed*20.)+.03*cos(ep.z*8.+vSeed*9.); float sn=step(ep.y,he); c=mix(c,col*.62+vec3(.10,.13,.17),sn*.7);
    float fl=0.; for(int i=0;i<7;i++){ float s=float(i)*5.1+vSeed*70.; float ph=fract(h11(s)-uTime*(.07+.06*h11(s+1.))); vec3 bp=vec3((h11(s+2.)-.5)*.78+sin(uTime*.9+s)*.04,-.32+ph*.76,(h11(s+3.)-.5)*.78); float t=dot(bp-vL,rd); fl+=smoothstep(.036,.018,length(vL+rd*t-bp))*step(0.,t)*step(t,tx); } c+=fl*vec3(.62,.68,.74);
    vec2 cn=vec2(step(.5,vSeed)*2.-1.,step(.5,fract(vSeed*7.))*2.-1.); float cd2=length(vL.xz-cn*.50)+.16*(vn(vL.xz*8.+vSeed*20.)-.5)+max(0.,.46-vL.y)*1.5; float cap=smoothstep(.44,.38,cd2); c=mix(c,vec3(.66,.76,.88)*(.72+.22*clamp(n.y,0.,1.)),cap); al=max(al,cap); spec=.45;
  }
  if(look==18){    // fireworks going off inside midnight glass
    c=col*(.16+.16*core)+vec3(.01,.02,.06)+back*col*.55+front*col*.25; al=.80; vec3 u1=normalize(cross(rd,vec3(.31,.93,.17))),u2=cross(rd,u1);
    for(int i=0;i<3;i++){ float f=float(i)*7.3+vSeed*90.; float T=uTime*(.42+.12*h11(f))+h11(f+1.); float id=floor(T),ph=fract(T); vec3 bp=(vec3(h11(id*3.1+f),h11(id*5.3+f)+.25,h11(id*7.7+f))-.5)*.46; float t=dot(bp-vL,rd); if(t<-.1||t>tx+.1) continue; vec3 q=vL+rd*t-bp; vec2 w=vec2(dot(q,u1),dot(q,u2)); w.y+=ph*ph*.08; float r=length(w),R=.34*(1.-exp(-ph*5.)); float sp=pow(.5+.5*cos(atan(w.y,w.x)*11.+id),7.); float b=sp*smoothstep(R+.02,R-.01,r)*smoothstep(R*.25,R,r)*(1.-ph)+exp(-r*r*260.)*smoothstep(.16,.0,ph)*2.; vec3 fc=h11(id+f)<.5?mix(col,vec3(1.,.9,.6),.35)*1.5:vec3(1.5,1.1,.5); c+=fc*b*1.1; al=max(al,min(1.,b)); } spec=.6;
  }
  if(look==19){    // magma: liquid fire, the special sinking block
    vec3 s=vL+rd*tx*.35; float q=vn3(s*3.0+vec3(0.,uTime*.55,0.)+vSeed*30.); float q2=vn3(vL*7.+vec3(0.,uTime*.9,0.)+q*2.); float h=q*.65+q2*.35; c=mix(vec3(.30,.03,.005),vec3(.86,.20,.012),smoothstep(.28,.50,h)); c=mix(c,vec3(1.12,.56,.07),smoothstep(.53,.70,h)); float dn=smoothstep(.10,.0,abs(fract((vL.y+abs(faceUV(n,vL).x)*.5)*1.5+uTime*.55)-.5)); c+=dn*vec3(.34,.15,.02)*step(abs(n.y),.5); al=.97; spec=.25;
  }
  if(look==20){    // gear block: solid brass with a cog turning in every face
    vec2 uv=faceUV(n,vL); float cw=(n.y>.5||n.x>.5||n.z<-.5)?-1.:1.; float g=cog(uv,.35,8.,uTime*.9*cw); /* clockwise on every face, the way the layer turns */ float br=vn(uv*vec2(60.,3.)+vSeed*9.)*.10; vec3 bd=vec3(.045,.10,.105)*(1.+br); vec3 ml=vec3(.80,.43,.10)*(.74+.30*dot(normalize(uv+.001),vec2(.6,-.8)))+br*.3; c=mix(bd,ml,g); float fr2=smoothstep(.385,.40,max(abs(uv.x),abs(uv.y))); c=mix(c,vec3(.56,.29,.07)*(.85+br*2.),fr2); vec2 rv=abs(uv)-.435; c+=smoothstep(.030,.018,length(rv))*vec3(.35,.24,.08); c+=smoothstep(.07,.03,length(uv))*vec3(.05,.65,.60); al=1.; spec=.5;
  }
  if(look==21){    // present: wrapping paper, ribbon and a glint
    vec2 uv=faceUV(n,vL); vec2 q=abs(uv); float rb=smoothstep(.085,.072,min(q.x,q.y)); float ed=smoothstep(.072,.085,min(q.x,q.y))*smoothstep(.10,.087,min(q.x,q.y)); vec2 st=fract(uv*5.)-.5; float dt=smoothstep(.17,.12,length(st)); c=mix(col*.80,mix(col,vec3(.9),.5),dt*.55)*(1.-ed*.35); float sw=.75+.35*sin((uv.x+uv.y)*9.-uTime*2.2); c=mix(c,vec3(.86,.52,.09)*sw,rb); if(n.y>.5){ float an=atan(uv.y,uv.x),r=length(uv); float bow=smoothstep(.03,-.02,r-.23*abs(sin(an*2.+.0))); c=mix(c,vec3(1.,.64,.14)*(.6+.6*r/.23),bow); c=mix(c,vec3(1.,.66,.15),smoothstep(.065,.05,r)); } al=1.; spec=.5;
  }
  if(look==22){    // rocket block: midnight tube, gold chevrons racing upwards and a fuse on top
    vec2 uv=faceUV(n,vL); bool top=abs(n.y)>.5; vec3 bs=mix(vec3(.02,.05,.24),vec3(.05,.17,.60),top?.45:uv.y+.5); float k; if(top){ float an=atan(uv.y,uv.x),r=length(uv); k=smoothstep(.0,.06,.34*(.62+.38*cos(an*5.-uTime*.8))-r); } else { float ch=fract((uv.y-abs(uv.x)*.8)*2.2-uTime*1.1); k=smoothstep(.0,.08,ch)*smoothstep(.36,.28,ch)*smoothstep(.40,.36,abs(uv.x)); }
    c=mix(bs,vec3(1.,.60,.10),k); float st=step(.95,h21(floor(uv*17.+vSeed*30.)))*(1.-k); c+=st*(.3+.3*sin(uTime*4.+uv.x*50.))*vec3(.5,.7,1.); c=mix(c,vec3(.62,.36,.07),smoothstep(.43,.455,max(abs(uv.x),abs(uv.y)))); al=.98; spec=.4;
  }
  if(look==23){    // sand art: coloured sand poured in bands behind the glass
    float lv=.22+.05*sin(vL.x*5.+vSeed*30.)+.04*sin(vL.z*6.+vSeed*11.); vec3 sp=vL.y<lv?vL:pe; float in_=step(sp.y,lv); float w=sp.y*8.+.7*sin(sp.x*5.+vSeed*20.)+.6*cos(sp.z*6.+vSeed*9.); float id=floor(w);
    vec3 sd=col*(.52+.50*h11(id*3.1+vSeed*7.)); sd=mix(sd,vec3(.80,.58,.28),step(.74,h11(id*5.7+vSeed*3.))*.6); sd*=.90+.20*h21(floor(sp.xy*55.+sp.z*37.)); sd*=.86+.14*smoothstep(.0,.16,fract(w)); c=mix(col*(.34+.3*core)+back*col*.45,sd,in_); al=mix(.62,.97,in_); spec=.45;
  }
  if(look==24){    // storm glass: slow cloud with a filament that lights up now and then
    vec3 s=vL+rd*tx*.4; float q=vn3(s*3.2+vec3(uTime*.12,uTime*.05,vSeed*30.)); float q2=vn3(s*6.5+q*2.2+vSeed*9.); float cl=smoothstep(.28,.75,q*.62+q2*.38); float fl=pow(max(0.,sin(uTime*.9+vSeed*43.)),14.);
    c=col*(.28+.62*cl)+vec3(.05,.07,.10)*(1.-cl)+back*col*.28+mix(col,vec3(.8,.9,1.),.5)*smoothstep(.05,.0,abs(q2-.5))*(.10+.75*fl)+col*core*fl*.25; al=.86; spec=.5;
  }
  if(look==25){    // glowcap: soft dark jelly with rows of glowing spots
    vec2 uv=faceUV(n,vL)*3.2+floor(vSeed*30.); vec2 id=floor(uv),f=fract(uv)-.5-(h22(id)-.5)*.34; float R=.15+.17*h21(id+4.); float dt=smoothstep(R,R-.06,length(f)); float hl=smoothstep(R*2.4,R*.6,length(f)); float pu=.72+.28*sin(uTime*1.4+h21(id)*30.);
    c=col*(.34+.42*core)+back*col*.2+mix(col,vec3(.72,1.,.82),.42)*(dt*.62+hl*.16)*pu; al=.90; spec=.42;
  }
  if(look==26){    // circuit: pulses running along traces printed inside dark glass
    vec2 g=faceUV(n,vL)*5.+floor(vSeed*20.)+.5; vec2 id=floor(g),f=fract(g)-.5; float h=h21(id+floor(vSeed*90.)); float ln=h<.38?abs(f.x):h<.76?abs(f.y):min(abs(f.x),abs(f.y)); float tr=smoothstep(.12,.05,ln); float nd=step(.76,h)*smoothstep(.30,.23,length(f)); float pu=pow(.5+.5*sin(dot(id,vec2(1.3,1.7))+dot(f,vec2(1.3,1.7))-uTime*2.4+vSeed*20.),3.);
    c=col*(.24+.26*core)+col*(tr*(.22+.55*pu)+nd*(.45+.35*pu))+back*col*.30+front*col*.42; al=.84; spec=.5;
  }
  if(look==27){    // northern lights: curtains hanging inside pale ice
    c=col*(.30+.26*core)+back*col*.34; for(int i=0;i<3;i++){ float f=float(i); vec3 s=vL+rd*(.12+f*.30); float w=s.x*4.2+sin(s.z*4.6+uTime*.45+vSeed*20.+f)*.9+f*2.1+vSeed*14.; float cu=pow(1.-abs(sin(w)),3.)*smoothstep(-.50,-.15,s.y)*smoothstep(.62,.0,s.y); c+=mix(col*1.1,vec3(.30,.95,.62),clamp(s.y+.35,0.,1.)*.45)*cu*.42; }
    float fro=smoothstep(.34,.5,max(abs(faceUV(n,vL).x),abs(faceUV(n,vL).y))+(vn(vL.xz*13.+vSeed*9.+vL.y*11.)-.5)*.16); c+=fro*mix(col,vec3(.75,.92,1.),.5)*.16; al=.82; spec=.6;
  }
  if(look==28){    // hourglass: the dial on top empties with the sand (vSeed carries how much is left)
    vec2 uv=faceUV(n,vL); float lf=vSeed; vec3 sand=mix(vec3(1.,.26,.06),vec3(.98,.68,.20),smoothstep(.20,.50,lf)); float low=smoothstep(.40,.15,lf)*(.5+.5*sin(uTime*7.)); c=vec3(.16,.075,.03)+vec3(.05,.03,.01)*vn(uv*vec2(8.,40.));
    if(abs(n.y)>.5){ float r=length(uv),an=fract(atan(uv.x,uv.y)/6.2832+1.); float rg=smoothstep(.375,.36,r)*smoothstep(.215,.23,r); c=mix(c,vec3(.30,.16,.07),smoothstep(.41,.395,r)); c=mix(c,vec3(.10,.05,.025),rg); c=mix(c,sand*(1.+.35*low),rg*step(an,lf)); float hg=smoothstep(.012,-.012,max(abs(uv.x)-.03-.62*abs(uv.y),abs(uv.y)-.13)); c=mix(c,sand,hg); }
    else { float ay=abs(uv.y); float wd=.045+.27*smoothstep(0.,.30,ay); float gl=smoothstep(.01,-.01,max(abs(uv.x)-wd,ay-.34)); c=mix(c,vec3(.10,.20,.24),gl); float up=step(0.,uv.y)*step(uv.y,.33*lf),dn=step(uv.y,-.34+.33*(1.-lf)+.05*(1.-abs(uv.x)*4.)); float st=step(uv.y,0.)*smoothstep(.022,.012,abs(uv.x)); c=mix(c,sand*(.85+.15*h21(floor(uv*50.+vec2(0.,uTime*9.)))),gl*max(st,max(up,dn))); c=mix(c,vec3(.78,.46,.13),step(.34,ay)*step(ay,.42)); }
    c=mix(c,vec3(.66,.38,.11),smoothstep(.425,.45,max(abs(uv.x),abs(uv.y)))); al=1.; spec=.45;
  }
  if(look==29){    // storm block: a captive cloud and the bolt it is about to throw
    vec2 uv=faceUV(n,vL); float q=vn(uv*4.+vSeed*20.+vec2(uTime*.25,0.))*.6+vn(uv*9.-uTime*.2+vSeed*5.)*.4; c=mix(vec3(.035,.06,.13),vec3(.20,.29,.44),smoothstep(.25,.8,q)); float d=min(segd(uv,vec2(.11,.34),vec2(-.11,.00)),min(segd(uv,vec2(-.11,.00),vec2(.11,.03)),segd(uv,vec2(.11,.03),vec2(-.09,-.34)))); float pu=.78+.22*sin(uTime*3.+vSeed*30.); c+=vec3(.30,.62,1.)*exp(-d*13.)*.55*pu; c=mix(c,vec3(1.,.88,.36)*pu*1.05,smoothstep(.055,.035,d)); c=mix(c,vec3(.22,.42,.78),smoothstep(.43,.455,max(abs(uv.x),abs(uv.y)))); al=.98; spec=.45;
  }
  if(look==30){    // spore: a mushroom cap pressed into the block, breathing
    vec2 uv=faceUV(n,vL); float br=.5+.5*sin(uTime*1.8+vSeed*20.); c=vec3(.02,.09,.085)+vec3(.02,.07,.06)*vn(uv*9.+vSeed*20.);
    if(abs(n.y)>.5){ float r=length(uv); float cap=smoothstep(.385,.37,r); vec3 cp=mix(vec3(.98,.50,.10),vec3(.74,.20,.04),smoothstep(.05,.40,r)); float sp=0.; for(int i=0;i<7;i++){ float f=float(i); float a=f*1.047+.4,R=i==6?0.:.235; sp=max(sp,smoothstep(i==6?.085:.062,i==6?.065:.044,length(uv-vec2(cos(a),sin(a))*R))); } cp=mix(cp,vec3(.80,1.,.78)*(.80+.2*br),sp); c+=vec3(.10,.85,.60)*smoothstep(.10,.0,abs(r-.39-.06*br))*.45; c=mix(c,cp,cap); }
    else { float y=uv.y; float cw=.36*sqrt(max(0.,1.-pow((y-.02)/.32,2.))); float cap=step(.02,y)*smoothstep(.012,-.012,abs(uv.x)-cw); float stm=step(y,.04)*step(-.43,y)*smoothstep(.012,-.012,abs(uv.x)-.09-.05*smoothstep(-.1,-.43,y)); c=mix(c,vec3(.74,.76,.56)*(.65+.35*smoothstep(-.43,.05,y)),stm); c=mix(c,mix(vec3(.72,.20,.04),vec3(.98,.50,.10),smoothstep(.02,.34,y)),cap); c=mix(c,vec3(.80,1.,.78),cap*max(smoothstep(.055,.04,length(uv-vec2(-.14,.15))),max(smoothstep(.05,.035,length(uv-vec2(.12,.12))),smoothstep(.045,.03,length(uv-vec2(.01,.24)))))); }
    c=mix(c,vec3(.06,.46,.36),smoothstep(.43,.455,max(abs(uv.x),abs(uv.y)))); al=1.; spec=.35;
  }
  if(look==31){    // flicker block: a lamp; vSeed is its brightness
    vec2 uv=faceUV(n,vL); float on=vSeed; float q=max(abs(uv.x),abs(uv.y)); float r=length(uv); vec3 lt=mix(vec3(.10,.78,1.),vec3(1.,.80,.22),step(r,.30)); float tb=smoothstep(.030,.012,abs(q-.385)); float ring=smoothstep(.030,.014,abs(r-.20))*step(.0,max(.11-uv.y*step(abs(uv.x),.10),step(.09,abs(uv.x)))); float br=smoothstep(.032,.016,segd(uv,vec2(0.,.07),vec2(0.,.25)));
    ring*=1.-step(abs(uv.x),.075)*step(0.,uv.y); float k=max(tb,max(ring,br)); c=mix(vec3(.030,.036,.052),vec3(.045,.14,.22),on); c+=lt*(exp(-abs(q-.385)*16.)*.30+exp(-abs(r-.2)*14.)*.22)*on; c=mix(c,mix(vec3(.17,.19,.23),lt*1.05,on),k); al=mix(.62,.97,on); spec=mix(.2,.45,on);
  }
  if(look==32){    // frost heart: a snowflake burning cold inside blue ice
    vec2 uv=faceUV(n,vL); float r=length(uv),an=atan(uv.y,uv.x)+uTime*.12; float sa=abs(mod(an+.5236,1.0472)-.5236); vec2 p=vec2(cos(sa),sin(sa))*r; float d=min(segd(p,vec2(0.),vec2(.36,0.)),min(segd(p,vec2(.18,0.),vec2(.265,.085)),segd(p,vec2(.27,0.),vec2(.335,.065)))); float pu=.80+.20*sin(uTime*2.2+vSeed*20.); float f=vn(uv*9.+vSeed*20.)*.6+vn(uv*21.)*.4; c=mix(vec3(.015,.085,.26),vec3(.05,.27,.56),f)+vec3(.15,.55,1.)*exp(-d*15.)*.42*pu; c=mix(c,vec3(.80,.95,1.)*pu,smoothstep(.028,.012,d)); float fro=smoothstep(.36,.48,max(abs(uv.x),abs(uv.y))+(f-.5)*.16); c=mix(c,vec3(.50,.72,.88),fro*.75); al=.98; spec=.5;
  }
  if(look>=11&&look<13){    // landing preview
    float st=smoothstep(.35,.5,abs(fract((vL.x+vL.y+vL.z)*2.6-uTime*.9)-.5)*1.4);
    vec3 gc=look==12?vec3(1.,.16,.10):col;
    c=gc*(.25+.22*st)+gc*(front*1.25+back*.45); al=.30+front*.45; spec=.15;
  }
//end
  if(look<1||look>32){   // glass
    float deep=.30+.55*(tx/1.2);
    c=col*deep+col*core*.42+et*col*.16+back*(col*.85+.06)*.6; al=.70+.14*back; spec=.62;
  }
  // light from above keeps stacked blocks readable
  c*=.80+.30*clamp(n.y*.8+.35,0.,1.);
  if(uCaustic>0.){ vec2 q=vW.xz*1.3+vW.y*.4; float ca=pow(abs(sin(q.x*2.1+uTime*.9+sin(q.y*1.7+uTime*.6)*1.5)*sin(q.y*2.3-uTime*.7+sin(q.x*1.9)*1.4)),6.); c+=ca*uCaustic*vec3(.45,.85,.9)*clamp(n.y+.25,0.,1.); }
  er=mix(er,er*(col*1.7+.12),skin?.62:look==8?.8:look>18?.75:.2); vec3 hi=er*(fr*.80+.045)*spec*2. + front*(col*.5+.08)*.42*spec;
  c+=col*glow*(.35+.9*core+front*.8); if(skin) hi+=vec3(1.,.62,.16)*(front*.9+fr*.5)*sg;
  c=mix(c,vec3(1.5,1.45,1.3)+col*.8,clamp(vFx.z,0.,1.)*(look==2?.55:.85));
  al=clamp(al+fr*.3+vFx.z*.5,0.,1.);
  gl_FragColor=vec4((c*al+hi)*a,al*a);
}`;

// For a driver that still refuses the full shader: every block is plain tinted glass, with a landing preview.
const lite = frag.replace(/\/\/looks[\s\S]*\/\/end\n/, '').replace('if(look<1||look>32)', 'if(true)');

export class Blocks {
  constructor(scene, shared) {
    const base = roundedCube();
    this.uniforms = { ...shared, uAccent: { value: new THREE.Color('#58b7ff') } };
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation, premultipliedAlpha: true,
    });
    this.mat = mat;
    // group 0 draws before the active-layer tiles, group 1 after them
    this.groups = [2, 6].map((order) => {
      const g = new THREE.InstancedBufferGeometry();
      g.index = base.index; g.attributes.position = base.attributes.position; g.attributes.normal = base.attributes.normal;
      const arr = {};
      for (const k of ['aPos', 'aScale', 'aCol', 'aFx']) { arr[k] = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, arr[k]); }
      const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = order; scene.add(mesh);
      return { g, arr, list: [], mesh };
    });
    this.cam = new THREE.Vector3();
  }
  /** Called when a shader would not compile. Returns true if it was this one and a simpler one takes over. */
  simplify(source) { if (this.mat.fragmentShader === lite || !source.includes('vFx')) return false; this.mat.fragmentShader = lite; this.mat.needsUpdate = true; return true; }
  begin() { this.groups[0].list.length = 0; this.groups[1].list.length = 0; }
  /** b: {x,y,z,yaw,sx,sy,sz,seed,r,g,b,a,look,glow,flash} */
  push(b, group = 1) { if (b.a > 0.004 && b.sx > 0.004) this.groups[group].list.push(b); }
  end(camera) {
    const f = camera.getWorldDirection(this.cam), p = camera.position;
    for (const { g, arr, list } of this.groups) {
      for (const b of list) b.d = (b.x - p.x) * f.x + (b.y - p.y) * f.y + (b.z - p.z) * f.z;
      list.sort((a, b) => b.d - a.d);
      const n = Math.min(MAX, list.length);
      const P = arr.aPos.array, S = arr.aScale.array, C = arr.aCol.array, F = arr.aFx.array;
      for (let i = 0, o = 0; i < n; i++, o += 4) { // plain writes: no throwaway arrays every frame
        const b = list[i];
        P[o] = b.x; P[o + 1] = b.y; P[o + 2] = b.z; P[o + 3] = b.yaw || 0;
        S[o] = b.sx; S[o + 1] = b.sy; S[o + 2] = b.sz; S[o + 3] = b.seed || 0;
        C[o] = b.r; C[o + 1] = b.g; C[o + 2] = b.b; C[o + 3] = b.a;
        F[o] = b.look; F[o + 1] = b.glow || 0; F[o + 2] = b.flash || 0; F[o + 3] = b.tilt || 0;
      }
      for (const k in arr) { arr[k].clearUpdateRanges(); arr[k].addUpdateRange(0, n * 4); arr[k].needsUpdate = true; }
      g.instanceCount = n;
    }
  }
}
