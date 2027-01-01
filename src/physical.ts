import { paintNames, paintPlates } from './plates'
import { showroom } from './showroom'
import { branding, type Shop } from './lojas'
import * as T from 'three'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { atmosphere } from './shaders'
import { asset } from './data'
const vertex = /*glsl*/ `
uniform float clock;
attribute vec3 tint;
attribute vec2 fx;
#ifdef PAVEMENT
attribute vec2 stopDistances;
varying vec2 stopAhead;
#endif
varying vec3 P,N,dim;
varying vec2 st;
flat out vec2 tag;
varying vec3 paint,local;
#if defined(COUPE) || defined(FLEET)
varying vec3 cabinRay;
#endif
void main(){
  vec4 world=vec4(position,1.);
  #ifdef USE_INSTANCING
    world=instanceMatrix*world;
  #endif
  world=modelMatrix*world;
  #if defined(MOORED) && defined(USE_INSTANCING)
    // Use one tangent plane per anchor. All vertices rotate together,
    // including the mast. Ease back to the static pose beyond the swell.
    vec3 center=(modelMatrix*instanceMatrix[3]).xyz;
    float radius=length(center.xz-cameraPosition.xz);
    if(radius<155.){
      vec3 wave=swell(center.xz)*(1.-smoothstep(41.,155.,radius));
      vec3 n=normalize(vec3(-wave.y*.54,1.,-wave.z*.54));
      vec3 axis=vec3(n.z,0.,-n.x);
      vec3 turn=cross(axis,world.xyz-center);
      world.xyz+=turn+cross(axis,turn)/(1.+n.y);
      world.y+=wave.x;
    }
  #endif
  #ifdef PAVEMENT
  stopAhead=stopDistances*.01;
  #elif !defined(FLEET) && !defined(COUPE)
  if(fx.x>=95.&&fx.x<=97.){
    // Smooth normals live in UV for swept props and characters.
    vec3 n=vec3(uv,1.-abs(uv.x)-abs(uv.y));
    n.xy+=mix(vec2(1.),vec2(-1.),step(vec2(0.),n.xy))*max(0.,-n.z);
    N=normalize(n);
    float beat=mod(clock/1.36,4.);
    if(fx.x==96.){
      float dt=abs(mod(beat-floor(fx.y)+2.,4.)-2.);
      float jump=max(0.,1.-dt*dt*24.);
      float bend=sin(3.14159*min(1.,dt*3.1));
      world.y+=.43*jump-.162*bend*fract(fx.y);
    }
    if(fx.x==97.){
      float t=fract(beat);
      float u=(1.-2.*abs(mod(beat,2.)-1.))*3.15;
      float v=(clamp(beat-1.,0.,1.)-max(0.,beat-3.))*2.46-1.23;
      world.xz+=mat2(cos(fx.y),sin(fx.y),sin(fx.y),-cos(fx.y))*vec2(u,v);
      world.y+=9.06*t*(1.-t);
    }
  }
  if(fx.x>=101.&&fx.x<=104.){
    // Articulate both arms around the shoulder line. Lower into a ready
    // pose while a teammate plays, drive up into the ball at contact.
    float beat=mod(clock/1.36,4.);
    float dt=abs(mod(beat-(fx.x-101.)+2.,4.)-2.);
    float angle=smoothstep(.035,.56,dt)*(1.56+.23*sin(clock*3.1+fx.x*1.81));
    float bend=sin(3.14159*min(1.,dt*3.1));
    float delta=sin(angle)*uv.x+(cos(angle)-1.)*uv.y;
    world.xz+=delta*vec2(sin(fx.y),-cos(fx.y));
    world.y+=(cos(angle)-1.)*uv.x-sin(angle)*uv.y
             +.43*max(0.,1.-dt*dt*24.)-.115*bend;
  }
  if(fx.x==108.){
    float t=fract(clock*(2.22+fx.y)+fx.y);
    world.xz+=uv*t;
    world.y+=t*(1.-t)*(1.12+.7*fx.y);
  }
  // Keep pegs on the line while hems catch the sea breeze.
  if(fx.x==66.){
    float gust=sin(clock*1.91+position.x*.52+position.z*.43);
    float hem=(1.-uv.y)*(.05*gust+.023*sin(clock*3.41+uv.x*5.+position.z));
    world.xyz+=vec3(.68*hem,abs(hem)*.48,-hem);
  }
  if(fx.x==56.||fx.x==57.){
    float phase=uv.x*9.7-clock*4.67+position.x*.03;
    float fold=(sin(phase)*.156+.053*sin(phase*2.1+uv.y*.76))*uv.x;
    world.xyz+=vec3(.23*fold,uv.x*(.052*cos(phase)-.085*uv.x),fold);
  }
  if(fx.x==47.){
    vec3 view=cameraPosition-world.xyz;
    vec3 along=vec3(sin(fx.y),uv.y,cos(fx.y));
    vec3 side=cross(view,along);
    float width=max(abs(uv.x),min(.058,length(view)*.00045));
    world.xyz+=side*(sign(uv.x)*width*inversesqrt(max(.000001,dot(side,side))));
  }
  #endif
  #if defined(COUPE) || defined(FLEET)
  #ifdef USE_INSTANCING
  mat3 carBasis=mat3(modelMatrix)*mat3(instanceMatrix);
  N=carBasis*normal;
  #else
  mat3 carBasis=mat3(modelMatrix);
  N=carBasis*normal;
  #endif
  cabinRay=(world.xyz-cameraPosition)*carBasis;
  dim=position;
  #endif
  P=world.xyz;
  local=(viewMatrix*world).xyz;
  paint=tint;
  #ifdef USE_INSTANCING_COLOR
    if(fx.x==1.)paint*=instanceColor;
  #endif
  st=fx.x==1.?vec2(0.):uv; tag=fx;
  #ifdef USE_INSTANCING_COLOR
    // Stable decorative registration, including on moving vehicles.
    if(fx.x==85.)tag.y=floor(dot(instanceColor,vec3(341.,873.,493.))*11.);
  #endif
  #ifdef USE_INSTANCING_COLOR
    if(fx.x==1. && instanceColor.r>.86 && instanceColor.g>.59 && instanceColor.g<.8 && instanceColor.b<.18)
       st=vec2(position.y,abs(position.x));
    else if(fx.x==1.)st=vec2(0.);
  #endif
  gl_Position=projectionMatrix*vec4(local,1.);
}`
const fragment =
  atmosphere +
  /*glsl*/ `
varying vec3 paint,local;
#if defined(COUPE) || defined(FLEET)
varying vec3 cabinRay;
#endif
varying vec2 st;
flat in vec2 tag;
#ifdef PAVEMENT
varying vec2 stopAhead;
#endif
uniform sampler2D shopAtlas;
uniform sampler2D localShops;
uniform sampler2D shopRooms;
uniform sampler2D shopAlt;
uniform sampler2D shopSpecialists;
uniform sampler2D asphalt;
uniform sampler2D paving;
uniform sampler2D bark;
uniform sampler2D tiles;
uniform sampler2D streetAtlas;
uniform float signalClock;
uniform vec4 autoBody;
uniform float braking;
uniform sampler2D wetMirror;
uniform mat4 wetVP;
uniform float wetPlane;
uniform float clock;
${showroom}
float stripe(float dist,float radius,float aa){return 1.-smoothstep(max(0.,radius-aa),radius+aa,abs(dist));}
#ifdef PAVEMENT
float paveHash(vec2 key){
  vec3 p=fract(key.xyx*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
#endif
// 3 x 5 enamel lettering shared by mapped number plates and registrations.
float glyph(int code,vec2 xy){
  const int masks[20]=int[20](31599,11415,29671,29647,23497,31183,31215,29330,31727,31695,27565,4719,31143,23407,29842,31087,27566,18727,29847,31204);
  ivec2 cell=ivec2(clamp(floor(xy*vec2(3.,5.)),vec2(0.),vec2(2.,4.)));
  int bit=cell.y*3+2-cell.x;
  return float((masks[clamp(code,0,19)]>>bit)&1);
}
#if defined(COUPE) || defined(FLEET)
// Intersect the sightline through tinted glass with the upholstered seats.
// Panel space keeps the silhouettes fixed while the viewing angle changes.
float seatHit(vec3 p,vec3 ray,vec3 center,vec3 size){
  vec3 d=ray/size, o=(p-center)/size;
  float t=clamp(-dot(o,d)/dot(d,d),0.,2.35);
  vec3 delta=o+t*d;
  return (1.-smoothstep(.88,1.06,dot(delta,delta)))*smoothstep(.015,.085,t);
}
vec3 cabin(vec3 p,vec3 ray){
  float silhouette=0.;
  for(int i=0;i<4;i++){
    vec3 c=vec3((i%2==0?-.372:.372),.804,i<2?.055:.793);
    silhouette=max(silhouette,seatHit(p,ray,c,vec3(.251,.366,.131)));
    silhouette=max(silhouette,seatHit(p,ray,c+vec3(0.,.34,.046),vec3(.133,.124,.083)));
  }
  float farLight=smoothstep(.85,1.19,p.y+ray.y*.98);
  vec3 fabric=mix(vec3(.038,.053,.058),vec3(.254,.309,.322),farLight);
  return mix(fabric,vec3(.031,.032,.037),silhouette)*(.15+.85*day);
}
#endif
float pow8(float x){x*=x;x*=x;return x*x;}
void main(){
  vec3 norm=normalize(cross(dFdx(local),dFdy(local)))*mat3(viewMatrix);
  float k=abs(tag.x);
  #if defined(COUPE) || defined(FLEET)
  if(k>.5&&k<2.5&&abs(dot(norm,N))>.68){
    vec3 panel=dot(norm,N)<0.?-N:N;
    norm=normalize(mix(norm,panel,.92));
  }
  #endif
  vec3 col=paint;
  float d=length(local);
  float spec=0.;
  float enamel=0.;
  float windowMask=0.,coating=.18;
  float emit=0.;
  float ao=1.;
  float roughness=.62;
  vec4 mapping=vec4(0.);
  float metalness=0.;
  #ifdef PAVEMENT
  float wet=tag.x<0.?0.:weather.y;
  {
    vec2 pixel=fwidth(st);
    float aa=clamp(length(pixel),.006,.44)*.46;
    if(k<12.5){
      vec2 p=P.xz*.168;
      vec3 textureColor=texture2D(asphalt,p).rgb;
      mapping=vec4(p,TAR,.78);
      if(d<80.){
        float fade=1.-smoothstep(26.,80.,d);
        vec2 secondary=mat2(.8,.6,-.6,.8)*p*2.27;
        vec3 pebbles=texture2D(asphalt,secondary).rgb;
        textureColor=mix(textureColor,pebbles,.28*fade);
      }

      vec4 tar=texture2D(noiseTex,P.xz*.071);
      float w=max(.01,abs(tag.y));
      float span=max(1.,floor(k==12.?1.:paint.r*10.+.5));
      float mid=st.x;
      float x=mid+w*.5;
      float lane=fract(x*span/w);
      float margin=w*.5-abs(mid);
      float laneWidth=w/span;
      float edge=stripe(margin-.21,.066,aa);
      float dashed=stripe(min(lane,1.-lane)*laneWidth,.065,aa)*step(2.,span)*step(.48,margin)*step(.48,fract(st.y/5.8));
      // Two-way centrelines must not contain a second white dashed stripe.
      if(tag.y<0.)dashed*=smoothstep(.18,.32,abs(mid));
      float center=stripe(abs(mid)-.111,.054,aa)*step(tag.y,-.01)*step(2.,span);
      float aging=smoothstep(.182,.59,textureColor.r);
      if(k<11.5){
        // Sun-bleached warm asphalt: keep the texture's own RGB instead of
        // discarding it for a blue-tinted grey, which read as navy tarmac.
        col=textureColor*vec3(1.03,1.,.94)*(.80+.28*(texture2D(noiseTex,P.xz*.037).g-.5))
           *(1.-.149*pow8(abs(cos(lane*6.28))));
        float repair=smoothstep(.7,.83,tar.g)*smoothstep(.29,.73,tar.b);
        col*=1.-.235*repair;
        float joint=abs(fract(st.y*.045+.17*tar.r+.018*tar.b)-.5);
        col*=1.-.19*(1.-smoothstep(.002,.005+aa*.07,joint))*smoothstep(.12,.78,tar.a);
        float finish=floor(fract(k)*16.+.5);
        if(finish>3.5){
          mapping=vec4(P.xz*.27,SAND,.75);
          float dust=.64+.38*tar.r+.5*textureColor.g;
          col=mix(vec3(.562,.421,.293),vec3(.712,.608,.472),tar.g)*dust;
        }else if(finish>.5){
          bool slab=finish<1.5;
          bool granite=finish>2.5;
          mapping=vec4(P.xz*.32,granite?STONE:PAVER,.78);
          vec2 blocks=slab?st/vec2(3.1,4.4):st*(granite?vec2(4.5,7.6):vec2(5.,9.));
          if(!slab)blocks.x+=mod(floor(blocks.y),2.)*.5;
          vec2 edgeUV=abs(fract(blocks)-.5);
          float seam=smoothstep(slab?.492:.394,.5,max(edgeUV.x,edgeUV.y));
          float value=paveHash(floor(blocks));
          vec2 footprint=pixel*(slab?vec2(1./3.1,1./4.4):granite?vec2(4.5,7.6):vec2(5.,9.));
          float fade=1.-smoothstep(.05,.49,max(footprint.x,footprint.y));
          col=(granite?vec3(.395,.404,.421):slab?vec3(.573,.556,.514):vec3(.562,.484,.421))*
              (.664+.74*textureColor.g+.16*tar.g)*mix(1.,.83+.34*value-.3*seam,fade);
        }
        if(finish<.5 && k<10.5 && d<69.){
          // Saw-cut utility repairs and hot tar seams in lane coordinates.
          // Keep the patch out of intersections and away from line paint.
          vec2 work=vec2(x-laneWidth*(floor(x/laneWidth)+.5),st.y+31.*floor(x/laneWidth));
          float id=paveHash(vec2(floor(work.y/39.),floor(x/laneWidth)));
          vec2 offset=vec2(work.x+(id-.5)*1.48,mod(work.y,39.)-19.5);
          vec2 boundary=abs(offset)-vec2(.38+.43*id,1.02+2.97*id);
          float cut=max(boundary.x,boundary.y)+.061*(tar.r-.5);
          float show=(1.-smoothstep(38.,69.,d))*smoothstep(.49,.75,paint.g)*step(.34,id);
          float area=(1.-smoothstep(-aa,.065+aa,cut))*show;
          col=mix(col,textureColor.bgr*vec3(.685,.707,.735)*(.77+.4*tar.g),area);
          col*=1.-.46*show*stripe(cut,.027,aa);
          mapping.w*=1.-.32*area;
          float gutter=(1.-smoothstep(.352,.387+aa,margin+.068*(tar.a-.5)))*smoothstep(.37,.58,paint.g);
          float seam=stripe(mod(st.y+1.55,3.1)-1.55,.016,aa);
          float silt=1.-smoothstep(.025,.174,margin+.054*(tar.g-.5));
          float runoff=smoothstep(.29,.68,tar.a)*(.21+.44*wet)*silt;
          vec3 concrete=vec3(.469,.452,.409)*(.75+.45*tar.g-.24*seam-.18*wet-runoff);
          concrete*=.855+.395*textureColor.g;
          col=mix(col,concrete,gutter*.81*(1.-smoothstep(49.,69.,d)));
        }
        float mark=finish>3.5?0.:smoothstep(.28,.89,paint.g);
        if(k>10.5){
          mark=0.;
          col=vec3(.34,.335,.32)*(.45+1.15*textureColor.g);
          col=mix(col,vec3(.81,.80,.72),stripe(mod(st.y,8.2)-.15,.055,aa)*.86*
                  smoothstep(1.6,2.,abs((paint.b-.5)*20.)));
        }
        float crossOffset=(paint.b-.5)*20.;
        float bar=stripe(fract((mid+w*.5)*1.14)-.5,.245,aa)*stripe(crossOffset,1.47,aa);
        float approach=tag.y>0.||mid>=0.?1.:-1.;
        float stopLine=stripe(crossOffset*approach+2.86,.174,aa);
        if(tag.y<0.)stopLine*=smoothstep(.03,.27,abs(mid));
        float band=k>10.5?bar:max(bar,stopLine)*smoothstep(.09,.43,margin);
        mark*=smoothstep(1.61,2.2,abs(crossOffset));
        // Edge reflectors, recessed inspection covers and worn through arrows.
        // Painted into the road shader to avoid z-fighting or decal draw calls.
        float centerLane=(lane-.5)*laneWidth;
        float arrowY=mod(st.y+13.,74.)-37.;
        float head=stripe(abs(centerLane)-(.65-arrowY)*.48,.13,aa)*stripe(arrowY-.12,.6,aa);
        float stem=stripe(centerLane,.127,aa)*stripe(arrowY+1.01,1.72,aa);
        float arrow=max(head,stem)*step(2.,span)*step(.01,tag.y)*step(1.12,margin)*smoothstep(3.8,7.,abs(crossOffset));
        float toStop=approach>0.?stopAhead.x:stopAhead.y;
        if(toStop>-.34 && toStop<5.4 && d<105. && k<10.5 && finish<3.5){
          // Mark the approaching lanes only. Single-lane two-way streets
          // have no directional lane division, so keep text on their half.
          float divided=tag.y<0.&&span<1.5?1.:0.;
          float breadth=mix(laneWidth,w*.5,divided);
          float center=mix(centerLane,mid-approach*w*.25,divided);
          vec2 paper=vec2(center*approach/min(2.68,breadth*.89)+.5,(4.84-toStop)/3.58);
          float stencil=0.;
          if(all(greaterThan(paper,vec2(.012)))&&all(lessThan(paper,vec2(.988))))
            stencil=texture2D(streetAtlas,(vec2(7.,0.)+paper)*vec2(.125,1./24.)).a;
          float paintStop=max(stencil,stripe(toStop,.181,aa)*smoothstep(.14,.31,margin));
          band=max(band,paintStop*(1.-smoothstep(64.,103.,d)));
          arrow=0.;
        }
        float track=1.-smoothstep(.105,.35,abs(abs(centerLane)-min(.82,.243*laneWidth)));
        // .86-scale aggregate is sub-pixel past ~90 m (mip mean .5).
        float aggregate=d<90.?texture2D(noiseTex,P.xz*.86).b:.5;
        col*=.90+.20*aggregate-.101*track;
        col+=vec3(.048,.034,.016)*(1.-smoothstep(.29,.92,margin))*tar.a;
        float stripePaint=max(max(band,mark*max(arrow,max(dashed,edge))),mark*center);
        roughness=mix(finish>.5?.74:mix(.78,.46,track),.49,stripePaint)-.17*wet;
        mapping.w*=1.-.51*stripePaint;
        float wear=.68+.32*smoothstep(.18,.58,texture2D(noiseTex,p*.42).a);
        col*=.88+.24*texture2D(noiseTex,P.xz*.041).r;
        col=mix(col,vec3(.98,.94,.82),max(band,mark*max(arrow,max(dashed,edge)))*wear*(.64+.34*aging));
        col=mix(col,vec3(.99,.71,.12),mark*center*(.73+.23*aging));
        if(d<52.&&k<10.5){
          vec2 metal=vec2(x-.67*laneWidth,mod(st.y+11.,53.)-27.);
          float radius=length(metal);
          float hatch=stripe(radius,.371,aa);
          float grain=.16+.09*step(.5,fract((metal.x+metal.y)*21.))*step(.44,fract((metal.y-metal.x)*21.));
          grain+=stripe(radius-.297,.012,aa)*.2-stripe(radius-.34,.013,aa)*.13;
          col=mix(col,vec3(grain,grain*.982,grain*.945),hatch*mark);
          float stud=stripe(margin-.375,.054,aa)*stripe(mod(st.y,11.6)-2.3,.096,aa)*mark;
          col=mix(col,vec3(.956,.899,.716),stud);
          metalness=.58*hatch*mark;
          roughness=mix(roughness,.34-.12*wet,max(stud,hatch*mark));
          spec+=hatch*.43+stud*.66;
        }
        // Recessed drain grates and metal edge channels in the asphalt.
        float longitudinal=mod(st.y+(mid<0.?9.31:0.),22.);
        float channel=k<10.5&&finish<3.5?smoothstep(.5,.79,paint.g)*smoothstep(1.82,2.5,abs(crossOffset)):0.;
        float grate=channel*stripe(margin-.231,.158,aa)*stripe(longitudinal-6.,.407,aa);
        float slots=mix(.5,step(.51,fract(longitudinal*14.)),1.-smoothstep(.012,.046,aa));
        float frame=channel*stripe(margin-.231,.197,aa)*stripe(longitudinal-6.,.46,aa);
        if(finish<3.5)col=mix(col,vec3(.18,.178,.159),frame*.75);
        ao*=1.-.36*grate*(1.-slots);
        float ribs=stripe(margin-.231,.011,aa);
        slots=max(slots,ribs);
        col*=1.-.23*frame*(1.-grate);
        col=mix(col,mix(vec3(.039),vec3(.23,.238,.226),slots),grate*.92);
        metalness=max(metalness,.64*slots*grate);
        roughness=mix(roughness,.42-.13*wet,grate);
        col*=.86+.14*smoothstep(.05,.375,margin);
      }else{
        col=vec3(.58,.24,.17)*(.72+.95*textureColor.g)*(.86+.23*tar.b);
        // Bicycle stencil repeats along separately mapped cycleways.
        vec2 bike=vec2(st.x,mod(st.y,37.)-18.5);
        float tyre=stripe(length(vec2(abs(bike.x)-.433,bike.y))-.205,.034,aa);
        float frame=stripe(abs(bike.x)-(.395-bike.y*.57),.03,aa)*stripe(bike.y-.163,.164,aa);
        float saddle=stripe(bike.y-.325,.033,aa)*stripe(bike.x,.24,aa);
        col=mix(col,vec3(.97,.91,.84),max(tyre,max(frame,saddle))*.92);
        col=mix(col,vec3(.98,.88,.68),max(edge,stripe(mid,.047,aa)*step(.54,fract(st.y/3.))));
      }
      ao*=k>10.5&&k<11.5?.9:mix(1.,.78+.22*smoothstep(0.,.73,margin),paint.g);
      spec+=.065;
    }else{
      // st is in metres along the surveyed strip. The same ground-space
      // mineral grain continues under the cut joints, without a second
      // competing square tile pattern from the old base colour texture.
      float lift=0.;
      float closeUp=1.-smoothstep(12.,38.,d);
      float detail=1.-smoothstep(.014,.076,aa);
      vec4 stain=texture2D(noiseTex,P.xz*.096);
      vec2 mineral=texture2D(asphalt,P.xz*.43).rg;
      float grit=.735+.64*mineral.r+.15*(stain.b-.5);
      vec2 q=vec2(abs(st.x)-abs(tag.y)*.5,st.y);
      mapping=vec4(P.xz*.52,STONE,.38);
      if(k<15.){
        // R holds width in 1/32 m on an attached walk. Isolated paths
        // use 0/255 for absence/presence of a surveyed guiding strip.
        bool path=paint.r<.002||paint.r>.998;
        float width=path?abs(tag.y):paint.r*(255./32.);
        if(path)q.x=st.x+width*.5;
        float center=(width+(path?0.:.18))*.5;
        float border=min(q.x-(path?0.:.18),width-q.x);
        float station=q.y+(!path&&st.x<0.?7.33:0.);
        float age=paveHash(vec2(floor(station/9.75),floor(width*4.)+(path?0.:sign(st.x))));
        float motif=floor(fract(k)*16.+.5);
        float edge=1.-smoothstep(.0,.48,max(0.,border));
        float crossDist=(paint.b-.5)*20.;
        float driveDist=(paint.g-.5)*20.;
        float damp=edge*(.28+.72*stain.g);
        roughness=.72;
        if(motif>5.5&&motif<11.5){
          // Pedra portuguesa: bed irregular, individually cut 5–7 cm
          // stones into mortar. Choose basalt/limestone per stone near
          // the camera, integrating the bands as the setts go subpixel.
          vec2 field=vec2(q.x-center,q.y);
          vec2 pattern=field;
          float settled=1.;
          float grain=.5;
          if(detail>.001){
            // Warp courses at two scales. The fine, filtered displacement
            // keeps neighbouring mortar edges coincident around chipped cuts.
            vec2 bend=textureLod(noiseTex,P.xz*.038,1.26).ba-.5;
            vec2 cells=field*vec2(18.8,17.6)+1.29*bend+.74*(stain.rb-.5)+.28*(mineral-.39);
            cells.x+=.43*mod(floor(cells.y),2.)+.37*paveHash(vec2(floor(cells.y),7.));
            vec2 id=floor(cells);
            grain=paveHash(id);
            vec2 p=fract(cells)-.5;
            pattern-=p*vec2(.032,.034)*detail;
            vec2 stone=abs(p);
            float rim=max(max(stone.x,stone.y),.68*(stone.x+stone.y)-.084-.057*grain);
            float inset=.49-rim-.032*grain;
            float mortar=1.-smoothstep(-aa*6.,.058+aa*6.,inset);
            settled+=detail*(.31*(grain-.5)-.327*mortar);
            lift+=detail*(.0034*(grain-.5)-.0052*mortar);
            ao*=1.-.15*detail*mortar;
          }
          float ink=0.;
          if(motif>10.5){
            // Copacabana and Leme: continuous, parallel rolling waves.
            float u=pattern.x+.47*sin(pattern.y*1.52);
            ink=1.-smoothstep(-aa-.019,aa+.019,abs(mod(u+.99,1.98)-.99)-.445);
          }else if(motif>9.5){
            // Ipanema and Leblon: interlocking angular bands and discs.
            vec2 p=mod(pattern+.9,1.8)-.9;
            float box=max(abs(p.x),abs(p.y));
            float circle=length(abs(p)-.9);
            ink=max(stripe(box-.614,.136,aa),stripe(circle,.361,aa));
          }else if(motif>8.5){
            // Vila Isabel's musical sidewalks. A decorative staff with
            // isolated note inlays, fitted to the actual available width.
            float x=pattern.x*max(1.,1.7/width);
            float staff=stripe(mod(x+.1175,.235)-.1175,.029,aa)*stripe(x,.51,aa);
            float bar=stripe(mod(pattern.y+1.8,3.6)-1.8,.037,aa)*stripe(x,.47,aa);
            float stem=mod(pattern.y+1.2,1.8)-.9;
            vec2 oval=vec2(x+.118,stem+x*.27);
            ink=max(max(staff,bar),max(stripe(length(oval*vec2(1.28,1.)),.142,aa),
                stripe(stem-.128,.032,aa)*stripe(x-.139,.267,aa)));
          }else if(motif>7.5){
            vec2 p=abs(mod(pattern+.78,1.56)-.78);
            ink=max(stripe(p.x+p.y-.715,.086,aa),stripe(p.x+p.y,.147,aa));
          }else if(motif>6.5){
            float curve=pattern.x+.323*sin(pattern.y*1.28);
            ink=max(stripe(curve,.2,aa),stripe(abs(curve)-.381,.046,aa));
          }
          if(motif<10.5)ink=max(ink,stripe(border-.119,.052,aa));
          vec3 limestone=vec3(.686,.664,.603)+vec3(.061,.044,.021)*(stain.r-.5);
          vec3 basalt=vec3(.211,.213,.205)+.048*(stain.a-.5);
          col=mix(limestone,basalt,ink)*settled*grit;
          roughness=mix(.636,.475,ink)+.071*(grain-.5)*detail;
        }else if(motif>3.5&&motif<5.5){
          bool pathTar=motif>4.5;
          mapping=vec4(P.xz*.32,pathTar?TAR:SAND,.73);
          col=pathTar?vec3(.349,.343,.325)*grit:vec3(.592,.48,.334)*grit*(.87+.26*stain.g);
        }else{
          bool sett=motif==3., brick=motif==2., tile=motif>11.5;
          bool small=sett||brick;
          // Centre complete courses on the walk. Match rectangular concrete
          // bays to the actual kerb-to-frontage distance.
          float span=width-(path?0.:.18);
          float pitch=span/max(1.,floor(span/(tile?.316:motif>.5?1.14:.825)+.5));
          vec2 size=small?(sett?vec2(.195,.127):vec2(.201,.101)):vec2(pitch,tile?pitch:motif>.5?1.84:1.16);
          vec2 slab=vec2(q.x-(path?0.:.18),station)/size;
          if(sett)slab+=.163*(stain.rg-.5)+.137*(mineral-.395);
          if(small)slab.x+=mod(floor(slab.y),2.)*.5;
          vec2 f=fract(slab);
          vec2 delta=min(f,1.-f)*size;
          float inset=min(delta.x,delta.y);
          float fade=1.-smoothstep(.09,.43,aa/min(size.x,size.y));
          float seam=stripe(inset,sett?.008:brick?.004:.006,aa)*fade;
          float piece=paveHash(floor(slab));
          float repair=step(.871,piece);
          vec3 base=sett?vec3(.463,.456,.44):brick?mix(vec3(.614,.442,.325),vec3(.531,.498,.439),age):
                    tile?mix(vec3(.668,.587,.452),vec3(.61,.596,.558),age):vec3(.598,.583,.548);
          if(!small && !tile){
            // A hairline split through older cast panels. Branches die
            // out inside the bay, without projecting onto adjacent slabs.
            float crackPath=f.x-.43-.27*(piece-.5)-.12*sin(f.y*5.+piece*27.)-.108*(stain.g-.5);
            float crack=stripe(crackPath*size.x,.004,aa)*step(.78,piece)*detail;
            base*=1.-.47*crack;
            lift-=.003*crack;
            float broom=sin(station*619.)*.027*(1.-smoothstep(.002,.009,aa));
            base*=1.+broom-.093*repair*fade;
          }
          col=base*grit*(1.+fade*(piece-.5)*(sett?.36:.176)-.33*seam);
          lift+=fade*(piece-.5)*(sett?.009:.0036)-seam*(sett?.011:.0055);
          ao*=1.-seam*.19;
          roughness=tile?.468:sett?.612:.758;
        }
        col*=mix(vec3(.928,.947,.958),vec3(1.041,1.023,.993),age);
        col*=1.-damp*(.16+.23*wet);
        // Water staining and old repairs gather at the kerb. Leave a clear
        // approach to a crossing, and put the wheel paths on actual drives.
        float apron=1.-smoothstep(1.49,1.59+aa,abs(driveDist));
        if(apron>.001){
          float groove=stripe(mod(q.x+.038,.076)-.038,.006,aa)*detail;
          float rubber=stripe(abs(driveDist)-.83,.213,.116+aa);
          float lip=stripe(abs(driveDist)-1.49,.014,aa)*detail;
          col=mix(col,vec3(.558,.546,.499)*grit*(1.-.18*groove-.14*rubber-.33*lip),apron);
          lift=mix(lift,-.005*groove-.006*lip,apron);
          roughness=mix(roughness,.71-.143*rubber,apron);
        }
        if(!path&&d<53.&&abs(crossDist)>1.98&&abs(driveDist)>2.32){
          // Damp joints and a few windblown leaves caught along the gutter.
          // Stable world-space cells, no decal meshes or new texture bindings.
          if(q.x<1.05&&d<19.){
            vec2 cell=P.xz*2.5;
            vec3 seed=texture2D(noiseTex,(floor(cell)+.5)*.0137).rgb;
            float moss=smoothstep(.47,.69,seed.r)*edge*closeUp;
            col*=1.-vec3(.19,.083,.22)*moss*(.55+wet);
            if(seed.g>.57){
              vec2 leaf=fract(cell)-.5-(seed.rb-.5)*.54;
              vec2 dir=normalize(vec2(seed.r-.5,seed.b-.497));
              vec2 t=vec2(dot(leaf,dir),dot(leaf,vec2(dir.y,-dir.x)));
              float blade=abs(t.y+t.x*t.x*.56)+t.x*t.x*3.7;
              float mask=1.-smoothstep(.046,.079+aa*1.8,blade);
              col=mix(col,mix(vec3(.324,.254,.103),vec3(.637,.437,.19),seed.b),
                      mask*closeUp*(1.-smoothstep(.43,1.05,q.x)));
            }
          }
          // Paired rectangular telecom lids, recessed frame and lifting slots.
          vec2 lid=vec2(q.x-.686,mod(station+2.67,36.7)-18.35);
          if(abs(lid.x)<.42 && abs(lid.y)<.68 && age>.25){
            float lip=max(abs(lid.x)-.314,abs(lid.y)-.536);
            float blend=1.-smoothstep(.016,.024+aa,lip);
            float rim=max(stripe(lip,.017,aa),stripe(lid.y,.008,aa));
            float slot=stripe(lid.x,.079,aa)*stripe(abs(lid.y)-.41,.019,aa);
            float grooves=stripe(mod(lid.y+.038,.076)-.038,.009,aa)*stripe(lid.x,.247,aa);
            vec3 lidColor=vec3(.458,.457,.421)*grit;
            col=mix(col,lidColor*(1.-.14*grooves-.53*rim-.68*slot),blend);
            lift=mix(lift,.002-.006*rim-.002*grooves-.005*slot,blend);
          }
          vec2 hatch=vec2(q.x-.78,mod(q.y+(st.x>0.?0.:8.4),23.)-11.5);
          float r=length(hatch);
          if(r<.323&&q.x>.41&&abs(lid.y)>.92&&age<=.75){
            float spoke=stripe(min(abs(hatch.x),abs(hatch.y)),.01,aa);
            float ring=stripe(mod(r+.024,.048)-.024,.005,aa)*detail;
            float slot=stripe(abs(hatch.x)-.176,.019,aa)*stripe(hatch.y,.042,aa);
            float grid=max(spoke,ring);
            vec3 iron=vec3(.257,.246,.219)*grit*(.86+.26*grid-.53*slot);
            iron*=1.-.53*stripe(r-.288,.012,aa);
            metalness=.59;roughness=.436;
            lift=.002*grid-.005*stripe(r-.294,.011,aa);
            col=mix(col,iron,1.-smoothstep(.286,.319,r));
          }
        }
        bool guide=path&&paint.r>.998;
        if(guide||abs(crossDist)<1.22){
          // 25 cm directional tiles along surveyed guide paths, turned
          // perpendicular to a dropped crossing with a two-tile alert pad.
          float x=guide?q.x-center:crossDist;
          float y=guide?q.y:q.x-.284;
          float pad=guide?0.:stripe(x,1.,aa)*stripe(y-.25,.25,aa);
          float lead=stripe(x,.125,aa)*(guide?1.:smoothstep(.48,.51,y)*(1.-smoothstep(1.23,1.26,y)));
          float strip=max(pad,lead);
          vec2 f=fract(vec2(x,y)*4.);
          float seam=stripe(max(abs(f.x-.5),abs(f.y-.5))-.5,.013,aa*4.);
          vec2 stud=fract(f*4.)-.5;
          float bump=1.-smoothstep(.114,.218+aa*8.,length(stud));
          float ribs=stripe(stud.x,.202,aa*16.)*stripe(f.y-.5,.424,aa*4.);
          float relief=mix(ribs,bump,pad)*(1.-smoothstep(.009,.032,aa));
          lift=mix(lift,.005*relief-.002*seam*detail,strip);
          vec3 warning=vec3(.853,.582,.129)*grit*(.93+.13*relief-.23*seam*detail);
          col=mix(col,warning,strip);
          roughness=mix(roughness,.594,strip);
        }
      }else{
        // Use distance along the street on both the granite cap and its
        // retaining face. Like the walking strip, joints are measured in m.
        bool facing=abs(tag.y)<.001;
        float run=facing?st.x:st.y;
        float block=floor(run/1.06);
        float mark=abs(mod(run+.53,1.06)-.53);
        float joint=stripe(mark,.009,aa)*detail;
        float chip=paveHash(vec2(block,83.));
        float edge=facing?st.y:min(abs(q.x),abs(q.x-2.61));
        float lip=1.-smoothstep(.014,.079,edge);
        float salt=facing?smoothstep(.046,.164,st.y):0.;
        col=vec3(.613,.599,.555)*grit*(1.+.134*(chip-.5)-.46*joint+.093*lip-.251*salt);
        col*=1.-.146*stain.a*stain.a;
        roughness=.67;
        lift=-.008*joint;
        if(facing)mapping.xy=vec2(run,st.y)*.52;
      }
      // Convert millimetres of relief to a view-space surface gradient.
      // The displacement fades below pixel size and never moves geometry.
      vec3 dx=dFdx(local),dy=dFdy(local);
      vec3 vn=mat3(viewMatrix)*norm;
      vec3 du=cross(dy,vn),dv=cross(vn,dx);
      vec3 grad=(du*dFdx(lift)+dv*dFdy(lift))/max(1.e-8,dot(dx,du));
      if(closeUp>0.){
        norm=normalize(vn-closeUp*grad*min(1.,.36/max(.001,length(grad))))*mat3(viewMatrix);
      }
    }
    if(autoBody.w>0.){
      vec2 facing=vec2(sin(autoBody.z),-cos(autoBody.z));
      vec2 rel=P.xz-autoBody.xy;
      vec2 box=vec2(dot(facing,rel),dot(vec2(-facing.y,facing.x),rel));
      float bodyDist=length(max(abs(box)-vec2(1.83,.724),vec2(0.)));
      float tyre=length((abs(box-vec2(.1145,0.))-vec2(1.34,.795))*vec2(.82,1.27));
      ao*=(.36+.64*smoothstep(.0,.85,bodyDist))*(.46+.54*smoothstep(.09,.433,tyre));
    }
  }
  #else
  // Imported cars only use kinds 0–4, 27 and 85. Exclude the entire
  // city material switch, including discard paths, from the vehicle programs.
  #if !defined(FLEET) && !defined(COUPE)
  if(k>46.5&&k<47.5){
    vec3 skin=mix(vec3(.092,.098,.105),vec3(.207,.217,.225),smoothstep(25.,145.,d));
    gl_FragColor=vec4(aerial(skin*(.38+.62*day)),1.);
    return;
  }
  #ifdef LANDMARK
  if(k>69.5&&k<70.5){
    vec2 grid=st*vec2(.68,.97);
    grid.x+=.5*mod(floor(grid.y),2.);
    vec2 joints=abs(fract(grid)-.5);
    float vein=smoothstep(.486,.498,max(joints.x,joints.y));
    float variation=fract(dot(floor(grid),vec2(.371,.673)));
    mapping=vec4(st*.24,PAVER,.78);
    col*=.827+.242*texture2D(paving,st*.24).r+.08*variation;
    col*=1.-.28*vein*(1.-smoothstep(12.,67.,d));
    col*=1.-.21*weather.y;
    roughness=.77-.5*weather.y;
    enamel=.18*weather.y;
  }else if(k>70.5&&k<71.5){
    vec2 cell=abs(fract(st)-.5);
    col=mix(vec3(.156,.249,.314),vec3(.624,.719,.78),smoothstep(.43,.49,max(cell.x,cell.y)));
    enamel=.51;spec=.57;roughness=.19;
  }else if(k>71.5&&k<72.5){
    windowMask=1.;coating=.91;roughness=.138;
    float level=.5+.5*cos(P.y*1.8);
    col*=.78+.27*level;
    col=mix(col,vec3(.982,.671,.309),afterDark()*(.38+.27*level));
    emit=.98*afterDark();
  }else if(k>72.5&&k<73.5){
    emit=.4+2.7*afterDark();
  }else if(k>73.5&&k<74.5){
    // Intersect the pool's reflected ray with the ribbed canopy in pier
    // coordinates. The water and underside move in parallax as the eye moves.
    vec2 waves=texture2D(noiseTex,st*.065+clock*vec2(.015,-.019)).gb-.5;
    norm=normalize(vec3(waves.x*.099,1.,waves.y*.099));
    vec3 ray=reflect(normalize(P-cameraPosition),norm);
    vec2 shift=ray.xz*14.6/max(.07,ray.y);
    vec2 hit=st+vec2(dot(shift,vec2(.358715,-.933443)),dot(shift,vec2(.933443,.358715)));
    float halfSpan=min(7.05+hit.x*.128,22.41-(hit.x-120.)*.059);
    float side=abs(hit.y-clamp(hit.x*.0095,0.,1.16));
    float roof=step(.0,hit.x)*step(hit.x,331.)*(1.-smoothstep(halfSpan-1.,halfSpan,side));
    float rib=max(1.-smoothstep(.2,.58,side),smoothstep(.23,.31,abs(fract(hit.x*.72)-.5)));
    vec3 skyWater=mix(vec3(.032,.133,.173),skySample(ray),day);
    vec3 steel=mix(vec3(.453,.287,.574),vec3(.842,.884,.864),day);
    vec3 reflection=mix(skyWater,steel,roof*(.39+.61*rib));
    float glints=pow(max(0.,1.-abs(waves.x+waves.y)),11.);
    vec3 basin=vec3(.185,.667,.724)*(.44+.56*day)*(1.+.234*glints);
    vec3 water=mix(basin,reflection,.19+.62*pow(1.-clamp(ray.y,0.,1.),3.));
    gl_FragColor=vec4(aerial(water),1.);
    return;
  }else if(k>74.5&&k<75.5){
    vec2 pane=fract(st);
    vec2 lead=abs(pane-.5);
    vec3 jewel=mix(paint,paint.gbr,.52*fract(dot(floor(st),vec2(.43,.7))));
    col=jewel*(.66+.39*step(.7,pane.y+pane.x))*(1.-.81*smoothstep(.44,.49,max(lead.x,lead.y)));
    emit=1.61*afterDark()+.18;
    windowMask=1.-smoothstep(.44,.49,max(lead.x,lead.y));
  }else if(k>77.5&&k<79.5){
    // Recessed sash windows and full-height office glazing.
    vec2 uv=st;
    if(k>78.5){
      vec2 axis=abs(norm.x)>abs(norm.z)?vec2(-norm.z,norm.x):vec2(norm.z,-norm.x);
      uv=vec2(dot(P.xz,axis),P.y)/vec2(2.08,4.15);
    }
    vec2 q=abs(fract(uv)-.5);
    float frame=max(q.x,q.y);
    float bars=min(q.x,abs(q.y-.186));
    float cover=1.-smoothstep(.018,.033,bars);
    float border=smoothstep(.425,.458,frame);
    float light=fract(dot(floor(uv),vec2(.347,.495)));
    float office=step(78.5,k);
    float lamp=afterDark()*mix(.72,step(.69,light),office);
    vec3 interior=mix(paint*(.72+.46*light),vec3(.956,.702,.39),lamp);
    float sash=max(border,cover*(1.-office))*(1.-smoothstep(110.,330.,d));
    col=mix(interior,mix(vec3(.66,.62,.53),vec3(.21,.24,.25),office),sash);
    windowMask=1.-sash;coating=mix(.24,.91,office);
    emit=lamp*(1.-sash);
    spec=.52;
    roughness=.24;
  }else if(k>81.5&&k<82.5){
    // Shallow hotel pools and MAM reflecting pool, independent of sea level.
    vec2 ripple=texture2D(noiseTex,P.xz*.081+clock*vec2(.012,-.016)).gb-.5;
    norm=normalize(vec3(ripple.x*.124,1.,ripple.y*.124));
    vec3 ray=reflect(normalize(P-cameraPosition),norm);
    float fresnel=pow(1.-clamp(ray.y,0.,1.),4.);
    col=mix(paint*(.82+.38*ripple.x),skySample(ray),.18+.61*fresnel);
    roughness=.13;spec=.62;
  }else if(k>79.5&&k<80.5){
    float oxide=texture2D(noiseTex,P.xz*.221+P.y*.063).r;
    col*=.8+.38*oxide;
    roughness=.49+.27*oxide-.21*weather.y;
    metalness=.41;
    spec=.76;
  }else if(k>80.5&&k<81.5){
    vec2 tile=vec2(dot(P.xz,vec2(norm.z,-norm.x)),P.y)*3.;
    vec2 p=fract(tile)-.5;
    float wave=sin(tile.y*1.7+sin(tile.x*2.3));
    col=mix(paint,vec3(.87,.883,.82),smoothstep(.1,.34,wave));
    col*=1.-.23*smoothstep(.46,.5,max(abs(p.x),abs(p.y)));
    mapping=vec4(tile*.21,TILE,.66);
    roughness=.28;
  }else if(k>76.5&&k<77.5){
    vec2 front=vec2(dot(P.xz-vec2(26565.46,-2700.2),vec2(.94187,.33594)),P.y-2.8);
    float across=abs(dot(norm.xz,vec2(.94187,.33594)));
    if(across>.7)front.x=dot(P.xz-vec2(26565.46,-2700.2),vec2(-.33594,.94187));
    vec2 grid=front/vec2(3.1,3.81);
    vec2 q=abs(fract(grid)-.5);
    float frame=max(q.x*1.18,q.y*1.46);
    float light=fract(dot(floor(grid),vec2(.73,.431)));
    float glass=1.-smoothstep(.37,.402,frame);
    float glazing=glass*smoothstep(.011,.025,q.x)*smoothstep(.013,.026,q.y);
    col=mix(vec3(.794,.748,.665)*(.91+.09*texture2D(paving,front*.3).r),vec3(.193,.265,.285),glazing);
    if(light>.73){col=mix(col,vec3(.963,.749,.423),glazing*afterDark());emit=glazing*afterDark();}
    windowMask=glazing;
  }else if(k>75.5&&k<76.5){
    vec2 q=fract(st);
    vec2 border=abs(q-.5);
    float aperture=(1.-smoothstep(.32,.435,border.x))*(1.-smoothstep(.21,.34,border.y));
    mapping=vec4(st*.211,PAVER,.76);
    col*=.72+.55*texture2D(paving,st*.211).r;
    col=mix(col,vec3(.123,.144,.136),aperture*(1.-.29*q.y));
  }else
  #endif
  if(k>94.5&&k<97.5){
    norm=normalize(N);
    if(dot(norm,cameraPosition-P)<0.)norm=-norm;
    spec=.18;
    roughness=.53;
    if(k>96.5){
      float spin=atan(norm.x,norm.z+.00001)+clock*4.1+.62*sin(3.*norm.y);
      col=mix(paint,vec3(.049,.215,.58),smoothstep(.09,.13,cos(3.*spin)));
      col=mix(col,vec3(.95,.968,.93),smoothstep(.72,.78,cos(3.*spin)));
    }
  }else if(k>97.5&&k<98.5){
    // Falling water, vertically stretched spray and aerated plunge.
    float stream=texture2D(noiseTex,vec2(st.x*1.3,st.y*.118-clock*.41)).g;
    float froth=texture2D(noiseTex,st*.75-vec2(0.,clock*1.23)).r;
    float impact=smoothstep(.79,.92,tag.y)+.42*exp(-abs(tag.y-.47)*18.);
    float streak=texture2D(noiseTex,vec2(st.x*2.3,st.y*.17-clock*.63)).b;
    float aeration=texture2D(noiseTex,vec2(st.x*1.9,st.y*.59-clock*.95)).g;
    float flecks=texture2D(noiseTex,vec2(st.x*4.1,st.y*1.5-clock*2.32)).b;
    if(.55*stream+.33*streak+.21*froth<.37-.14*impact || flecks+.5*aeration<.32)discard;
    col=mix(vec3(.139,.31,.32),vec3(.927,.958,.974),smoothstep(.17,.87,.47*stream+.35*froth+.48*streak+.33*impact));
    col*=.68+.39*aeration+.19*flecks;
    spec=.69;roughness=.22;enamel=.22;
  }else if(k>107.5&&k<108.5){
    col=paint;emit=.18;spec=.5;roughness=.16;
  }else if(k>98.5&&k<99.5){
    vec2 uv=P.xz*.65+P.y*vec2(.46,.25);
    vec3 grain=texture2D(noiseTex,uv).rgb;
    float moss=smoothstep(.24,.83,norm.y*.47+grain.r-.18*grain.g);
    col=mix(paint,vec3(.196,.301,.084),moss)*(.48+.52*grain.g+.23*grain.b);
    mapping=vec4(uv*.73,PAVER,.78);
    roughness=.54-.3*weather.y;
  }else if(k>99.5&&k<100.5){
    float selvedge=smoothstep(.463,.5,abs(st.x-.5));
    col*=.91+.09*sin(st.y*3.14)-.18*selvedge;
    col+=.12*max(0.,-dot(norm,sunDir))*paint*day;
  }else if(k>104.5&&k<105.5){
    vec2 cell=fract(st*vec2(23.,17.));
    if(max(cell.x,cell.y)<.79)discard;
    col*=.73+.14*sin(st.x*21.+st.y*6.);
  }else if(k>105.5&&k<106.5){
    vec3 interior=garageRoom(norm,normalize(P-cameraPosition),st,paint,tag.y>.5,d);
    gl_FragColor=vec4(aerial(interior),1.);
    return;
  }else if(k>106.5&&k<107.5){
    vec2 p=abs(st-.5);
    col=vec3(.036,.284,.494);
    if(p.x>.464||p.y>.454)col=vec3(.94);
    vec2 q=abs(st-vec2(.5,.525));
    if(length(max(q-vec2(.169,.199),0.))<.102)col=vec3(.95);
    if(q.x<.221&&st.y>.48&&st.y<.717)col=vec3(.047,.204,.337);
    if(abs(q.x-.173)<.044&&st.y>.108&&st.y<.272)col=vec3(.94);
    if(length(vec2(q.x-.179,st.y-.344))<.042)col=vec3(.065,.242,.349);
    emit=.19;
  }else if(k>90.5&&k<91.5){
    // Dry, flecked leaf surfaces and paired veins branching from the fold.
    float rib=abs(st.y), fine=1.-smoothstep(2.,9.,d);
    float fleck=texture2D(noiseTex,st*vec2(.78,.26)+tag.y*.7).b;
    float veins=abs(fract((st.x-.089*rib)*7.)-.5);
    float mid=1.-smoothstep(.013,.099,rib);
    col*=.74+.37*fleck+.15*step(.0,st.y);
    col*=1.-.37*smoothstep(.68,1.,rib)*fleck;
    col+=vec3(.21,.148,.042)*fine*(mid+.52*(1.-smoothstep(.0,.094,veins)));
    col*=1.-.23*weather.y;
    roughness=.82-.34*weather.y;
    spec=.11;
  }else if(k>91.5&&k<92.5){
    // Thermal receipts and foil snack sachets. Keep the print in UV space.
    vec2 q=abs(st-.5);
    if(tag.y<.5){
      float line=floor(st.x*17.);
      float ink=step(.52,fract(st.x*17.))*step(q.x,.42)*step(q.y,.22+.18*fract(line*.385));
      if(st.x>.71&&st.x<.91)ink=step(.46,fract(st.y*26.))*step(q.y,.32);
      col*=1.-.59*ink;
      roughness=.86;
    }else{
      float foil=smoothstep(.39,.421,q.x);
      col=mix(col,vec3(.77,.765,.697),foil)*(.89+.11*sin(116.*st.x));
      float oval=length(q*vec2(1.45,1.));
      col=mix(col,vec3(.989,.843,.311),1.-smoothstep(.235,.262,oval));
      if(q.x<.19&&abs(st.y-.44-.16*st.x)<.076)col=vec3(.94,.92,.78);
      spec=.58;roughness=.34;
    }
  }else if(k>92.5&&k<93.5){
    float ax=st.x;
    if(tag.y>.5){
      col=mix(col,vec3(.091,.287,.533),step(.39,ax)*step(ax,.615)+step(.84,ax));
      col*=.84+.16*sin(ax*103.);
      if(abs(ax-.49)<.031)col=vec3(.87,.94,.93);
      roughness=.26;spec=.76;
    }else{
      if(ax<.175||ax>.825)col=vec3(.737,.719,.68);
      else if(abs(ax-.51-.159*sin(st.y*12.566))<.087)col=vec3(.96,.93,.832);
      metalness=.73;roughness=.34;spec=.71;
    }
  }else if(k>93.5&&k<94.5){
    float fold=sin(81.*st.x+tag.y+3.*sin(5.*st.y+tag.y));
    float pleat=sin(136.*st.x+5.*st.y);
    col*=.84+.23*fold+.11*pleat;
    norm=normalize(norm+vec3(fold,.27*pleat,pleat)*.137);
    spec=.48;roughness=.36;
  }else if(k>89.5&&k<90.5){
    // Printed bus route diagrams and visitor maps. Illustrative, never
    // navigation instructions. Stagger the paper weathering per location.
    vec2 grid=st*vec2(6.,11.);
    vec2 cell=abs(fract(grid)-.5);
    vec3 paper=vec3(.86,.842,.751);
    if(st.y>.89||st.y<.063)paper=paint;
    else if(tag.y<.5){
      if(fract(grid.y)<.091)paper*=.59;
      if(st.x<.21)paper=mix(paint,vec3(.94,.514,.106),step(.5,fract(floor(grid.y)*.36)));
      else if(cell.x<.354&&cell.y<.196)paper*=.45;
    }else{
      float coast=st.x+.13*sin(9.*st.y);
      if(coast>.727)paper=vec3(.251,.603,.717);
      else{
        if(cell.x<.356&&cell.y<.41)paper=vec3(.727,.69,.589);
        if(coast<.24)paper=vec3(.326,.587,.342);
        if(abs(st.x-.51-.17*sin(st.y*5.))<.026)paper=vec3(.827,.258,.105);
        if(length(st-vec2(.585,.54))<.046)paper=vec3(.94,.116,.094);
      }
    }
    col=mix(paper,vec3(.671,.667,.558),smoothstep(4.,26.,d)*.71);
    enamel=.14;
  }else if(k>88.5&&k<89.5){
    vec2 uv=vec2(.8125+st.x*.1875,(31.-tag.y+st.y)/32.);
    float ink=texture2D(shopAtlas,uv).r;
    col=mix(paint,vec3(.988,.963,.856),ink);
    emit=.055+.17*ink;
    roughness=.49;
  }else if(k>87.5&&k<88.5){
    // PORTARIA in enamelled brass. Each 3x5 character starts at the bottom.
    const int letters[8]=int[8](31716,31599,31733,29842,11245,31733,29847,11245);
    vec2 q=(st-.5)*vec2(9.1,1.77)+vec2(4.,.5);
    ivec2 cell=ivec2(clamp(floor(vec2(fract(q.x)*4.,q.y*5.)),vec2(0.),vec2(3.,4.)));
    int bit=cell.y*3+2-min(2,cell.x);
    bool ink=q.x>=0.&&q.x<8.&&q.y>=0.&&q.y<1.&&cell.x<3&&
      ((letters[clamp(int(q.x),0,7)]>>bit)&1)==1;
    if(ink)col=mix(vec3(.997,.882,.633),paint,smoothstep(5.,14.,d));
    emit=.23;
  }else if(k>86.5&&k<87.5){
    // Small recessed porter window. Offset the back wall and terminal by
    // different depths, keeping their motion inside the stationary frame.
    vec3 eye=normalize(cameraPosition-P);
    vec2 slope=vec2(dot(eye,vec3(norm.z,0.,-norm.x))*.67,eye.y)/max(.32,dot(eye,norm));
    vec2 back=st-.5-slope*.83;
    float lamp=1.-smoothstep(.02,.6,length(back-vec2(.22,.34)));
    col=mix(vec3(.44,.395,.31),vec3(1.,.872,.622),lamp);
    vec2 keys=back+vec2(.26,.015);
    if(abs(keys.x)<.18&&abs(keys.y)<.226){
      vec2 grid=fract(keys*vec2(14.,10.));
      col=mix(vec3(.27,.21,.15),vec3(.72,.649,.48),step(.14,min(grid.x,grid.y)));
      if(grid.x>.39&&grid.x<.6&&grid.y<.47)col*=.23;
    }
    if(abs(back.x)>.57)col*=.59;
    vec2 desk=st-slope*.21;
    if(desk.y<.176)col=vec3(.34,.235,.164);
    if(abs(desk.x-.32)<.147&&abs(desk.y-.31)<.102)col=vec3(.091,.133,.147);
    if(st.y>.77+.07*tag.y)col=vec3(.45,.43,.39)*(.72+.17*cos(st.y*113.));
    windowMask=1.;
    emit=.44+.36*lamp;
  }else if(k>85.5&&k<86.5){
    // Metric openings leave actual depth between the street and the lobby.
    float axis=tag.y>1.5?st.y:st.x;
    float freq=tag.y>1.5?9.:tag.y>.5?6.6:8.;
    float bar=abs(fract(axis*freq)-.5);
    float fade=smoothstep(.18,.76,fwidth(axis)*freq);
    float limit=tag.y>1.5?.31:tag.y>.5?.189:.109;
    float grille=abs(fract(st.y*2.7)-.5);
    if(fade<.79&&bar>limit&&!(tag.y>.5&&tag.y<1.5&&grille<.033))discard;
    col*=mix(.75+1.8*bar,.58,fade);
    metalness=.36;
    roughness=.41;
  }else if(k>82.5&&k<83.5){
    float count=tag.y<10.?1.:tag.y<100.?2.:tag.y<1000.?3.:4.;
    vec2 uv=(st-.5)*vec2(4.38,1.73)+vec2(.5*count,.5);
    int code=int(mod(floor(tag.y/pow(10.,max(0.,count-1.-floor(uv.x)))),10.));
    float ink=0.;
    if(uv.x>0. && uv.x<count && fract(uv.x)<.79 && uv.y>0. && uv.y<1.)
      ink=glyph(code,vec2(fract(uv.x)/.79,uv.y));
    col=mix(col,vec3(.993,.958,.865),ink*(1.-smoothstep(7.,16.,d)));
    enamel=.21;
  }else if(k>83.5&&k<84.5){
    float roll=cos(st.x*119.38)*(1.-smoothstep(.012,.032,fwidth(st.x)));
    col*=.84+.17*roll+.18*texture2D(noiseTex,st*vec2(.42,.047)).g;
    if(tag.y<.5){
      vec2 uv=abs(st-vec2(.5,.68));
      if(uv.x<.231 && uv.y<.113){
        col=vec3(.945,.898,.749);
        if(uv.y>.073)col=mix(vec3(.119),vec3(.951,.62,.038),step(.52,fract((st.x+st.y)*11.)));
        if(uv.y<.047 && uv.x<.14)col=mix(col,vec3(.216),.84*step(.52,fract(st.y*46.)));
      }
    }
    roughness=.58;metalness=.18;
  }else
  #endif
  if(k>84.5&&k<85.5){
    vec2 uv=st*vec2(7.,1.);
    int i=int(floor(uv.x));
    int seed=int(tag.y);
    int code=i==0?10:i==1?11:i==2?12+seed%8:i==3?seed%10:i==4?10+(seed/20)%10:i==5?(seed/10)%10:(seed/100)%10;
    float ink=fract(uv.x)<.754?glyph(code,vec2(fract(uv.x)/.754,uv.y)):0.;
    col=mix(col,vec3(.044,.056,.067),ink*(1.-smoothstep(6.,19.,d)));
  }
  #if !defined(FLEET) && !defined(COUPE)
  else if(k>67.5&&k<68.5){
    vec2 grid=st*vec2(12.,4.);
    vec2 q=fract(grid);
    float label=fract(dot(floor(grid),vec2(.739,.387)));
    vec3 cover=mix(vec3(.94,.226,.104),vec3(.057,.436,.598),label);
    col=mix(paint,cover,step(.696,q.y));
    if(q.y>.78&&q.y<.921&&q.x>.136&&q.x<.883)col=vec3(.997);
    if(q.y>.29&&q.y<.66&&q.x>.06&&q.x<.94)
      col=texture2D(shopRooms,(vec2(mod(floor(grid.x),4.),floor(grid.y))+.15+.71*q)*.25).rgb;
    if(q.y<.256&&fract(q.y*23.)<.4&&q.x<.84)col*=.41;
    if(q.x<.045)col*=.38;
  }else if(k>66.5&&k<67.5){
    // Painted citrus, leaves and a narrow border on juice-bar tiles.
    vec2 q=st-.5;
    float r=length(q);
    vec3 pulp=tag.y<1.?vec3(.42,.69,.07):tag.y<2.?vec3(.94,.29,.14):tag.y<3.?vec3(.98,.67,.03):vec3(.58,.27,.57);
    col=max(abs(q.x),abs(q.y))>.452?paint:vec3(.965,.9,.667);
    if(r<.37){
      float spoke=abs(sin(4.*atan(q.x,q.y+.00001)));
      col=mix(vec3(.99,.9,.72),pulp,smoothstep(.05,.15,spoke)*smoothstep(.024,.055,r));
      if(r>.322)col=pulp*.77;
    }
    if(length((q-vec2(.155,.326))*vec2(1.,2.3))<.136)col=vec3(.168,.401,.132);
    spec=.41;
  }else if(k>65.5&&k<66.5){
    float x=abs(st.x-.5);
    if(tag.y<1.&&(x>.33&&st.y<.63||x<.095&&st.y>.919))discard;
    if(tag.y==1.&&(x<.063&&st.y<.74||x>.381))discard;
    col*=.79+.13*cos(st.x*32.+P.z)+.09*st.y;
    if(tag.y==2.&&fract(st.y*6.)<.195)col*=.71;
  }else if(k>64.5&&k<65.5){
    // Fine railings cut through to the recessed window behind.
    vec2 p=fract(st*vec2(7.,2.4))-.5;
    float picket=abs(p.x);
    float detail=1.-smoothstep(.18,.84,fwidth(st.x)*7.);
    float line=tag.y<1.?abs(p.y):tag.y<2.?abs(length(p*vec2(.78,1.))-.322):1.;
    if(picket>.091&&line>.044&&detail>.14)discard;
    col*=.79+.24*step(.0,p.x);spec=.39;
  }else if(k>63.5&&k<64.5){
    // Pool tile grid, moving caustics and reflected skylight.
    vec2 wave=st*vec2(3.8,2.4);
    vec2 n=sin(wave+clock*vec2(.74,-1.1)+sin(wave.yx*.71+clock*.64));
    vec2 tile=abs(fract((st+.019*n)*5.)-.5);
    float seam=smoothstep(.465,.5,max(tile.x,tile.y))*(1.-smoothstep(9.,34.,d));
    float light=pow(max(0.,.5*(n.x+n.y)),4.);
    col=mix(vec3(.046,.499,.576),vec3(.162,.689,.759),.5+.5*n.x*n.y);
    col+=vec3(.18,.22,.21)*light+.081*seam;
    norm=normalize(norm+vec3(.081*n.x,0.,.073*n.y));
    enamel=.69;spec=.82;roughness=.116;
  }else if(k>62.5&&k<63.5){
    vec2 board=clamp(st*8.,0.,7.999);
    col=mix(vec3(.164,.181,.146),paint,mod(floor(board.x)+floor(board.y),2.));
    col*=.95+.07*texture2D(noiseTex,st).r;
  }else if(k>61.5&&k<62.5){
    float r=abs(st.x-.5)*2.;
    float t=st.y;
    float edge=1.-pow(abs(2.*t-1.),tag.y<.5?1.35:2.75);
    float rib=fract(14.*t-r*1.17);
    if(tag.y>1.5&&rib<.16)edge*=.29;
    if(r>edge+.048)discard;
    float vein=(1.-smoothstep(.0,.062,r))+.28*smoothstep(.82,1.,rib);
    col*=.62+.47*t+.22*vein+.134*r;
    emit=.115;spec=.17;
  }else if(k>60.5&&k<61.5){
    // Painted gable panels. The UV grid is in metres, independent of wall length.
    vec2 tile=st*1.45;
    vec2 p=fract(tile)-.5;
    if(mod(floor(tile.x)+floor(tile.y)+tag.y,2.)<1.)p.x=-p.x;
    float shape=tag.y<1.?length(p-.5):tag.y<2.?abs(p.x+p.y):length(.5-abs(p));
    float stripe=smoothstep(.244,.27,shape)*(1.-smoothstep(.462,.49,shape));
    float wear=texture2D(noiseTex,st*vec2(.51,.14)).a;
    col=mix(mix(paint,vec3(.104,.222,.315),.54),vec3(.912,.838,.64),stripe);
    col*=.69+.51*wear;
  }else if(k>59.5&&k<60.5){
    // Fan guard, hub and service panel of a split-system condenser.
    vec2 p=(st-vec2(.334,.5))*vec2(1.72,1.);
    float r=length(p);
    float aa=max(.003,fwidth(r));
    float ring=1.-smoothstep(.032,.055,abs(r-.41));
    float grille=(.5+.5*cos(172.*r))*(1.-smoothstep(.011,.053,aa));
    float blade=sin(5.*atan(p.y,p.x+.00001)+r*10.);
    vec3 fan=vec3(.125+.093*blade+.23*grille);
    if(r<.092)fan=paint*.67;
    col=mix(paint,fan,1.-smoothstep(.398,.424,r));
    col*=1.-.26*ring;
    if(st.x>.67){
      col*=.78+.2*smoothstep(.67,.694,st.x);
      if(st.x<.952&&st.x>.736&&st.y>.63&&st.y<.812)col=vec3(.134,.355,.476);
      if(st.y<.47&&st.x>.726&&st.x<.961)col*=.73+.21*cos(st.y*93.);
    }
    spec=.23;
  }else if(k>58.5&&k<59.5){
    // Canvas blinds, individual bamboo slats or anodized aluminium louvers.
    float u=tag.y<1.?st.y*17.:tag.y<2.?st.x*11.:st.y*8.;
    float sharp=1.-smoothstep(.21,.75,fwidth(u));
    float slat=fract(u);
    if(slat<.128&&sharp>.83&&tag.y>0.)discard;
    col=paint*mix(.83,.62+.43*slat,sharp);
    if(tag.y<1.)col*=mix(vec3(1.),vec3(1.25,1.17,1.06),step(.54,fract(st.x*3.6)));
    if(tag.y==1.)col*=.74+.45*texture2D(noiseTex,st*vec2(3.,.18)).r;
    spec=tag.y>1.?.35:.08;
  }else if(k>57.5&&k<58.5){
    // Perforated concrete sunscreens: reveal the inset glass through openings.
    vec2 cell=st*4.;
    vec2 p=abs(fract(cell)-.5);
    float r=tag.y<1.?length(p):tag.y<2.?max(p.x,p.y):.74*(p.x+p.y);
    float detail=1.-smoothstep(.24,.8,fwidth(r));
    if(r<.308&&detail>.27)discard;
    col=paint*mix(.69,.48+.54*smoothstep(.31,.413,r),detail);
    col*=1.-.21*smoothstep(.467,.5,max(p.x,p.y))*detail;
  }else if(k>55.5&&k<57.5){
    if(k<56.5)col=mix(vec3(.984,.79,.063),vec3(.863,.151,.089),step(.5,st.y));
    else{
      vec2 flag=(st-.5)*vec2(1.42857,1.);
      float edge=abs(flag.x)*.69+abs(flag.y);
      col=mix(vec3(.034,.512,.238),vec3(.99,.847,.039),1.-smoothstep(.366,.384,edge));
      if(length(flag)<.247){
        col=vec3(.045,.162,.369);
        float sash=flag.y-.042+.36*flag.x+.46*flag.x*flag.x;
        if(abs(sash)<.018)col=vec3(.98);
        if(sash<-.025 && length(fract(flag*11.5)-.5)<.096)col=vec3(.82);
      }
    }
    col*=.9+.1*cos(st.x*9.7-clock*4.67+P.x*.03);
  }else if(k>52.5&&k<55.5){
    // Rail head at the recorded gauge. Embedded tramway flangeways leave
    // the surrounding street material visible, including road stencils.
    float rail=abs(st.x)-abs(tag.y)*.5;
    float aa=clamp(fwidth(st.x)*.49,.003,.069);
    bool groundPower=k>53.5&&k<54.5;
    bool rack=k>54.5;
    float head=stripe(rail-.033,.035,aa);
    float edge=stripe(rail,.099,aa);
    float feed=(groundPower||rack)?stripe(st.x,.087,aa):0.;
    if(tag.y<0.){
      if(edge+feed<.29)discard;
      col=vec3(.112,.12,.116);
    }else{
      mapping=vec4(P.xz*.727,PAVER,.93);
    vec3 gravel=texture2D(paving,P.xz*.727).rgb;
      float sleeper=stripe(mod(st.y,.642)-.321,.123,min(fwidth(st.y)*.45,.157));
      float pad=stripe(rail,.152,aa);
      col=vec3(.284,.249,.216)*(.36+gravel*1.64);
      col=mix(col,vec3(.429,.392,.344)*(.72+.62*gravel),sleeper);
      col=mix(col,vec3(.219,.146,.096),max(edge,sleeper*pad));
    }
    float teeth=rack?step(.42,fract(st.y*12.)):.61;
    col=mix(col,vec3(.274,.251,.217)*(.48+.64*teeth),feed);
    col=mix(col,vec3(.607,.605,.561),head);
    spec=.72*head;
    roughness=.26;
  }else if(k>51.5&&k<52.5){
    // Overlapping clay barrel tiles with filtered troughs and chipped lips.
    mapping=vec4(st*.293,CLAY,.75);
    vec2 row=st*vec2(6.3,3.13);
    float fade=1.-smoothstep(.22,.85,max(fwidth(row.x),fwidth(row.y)));
    float lip=1.-smoothstep(.0,.12,fract(row.y));
    float rib=cos(6.2832*row.x);
    col=paint*(.72+.48*texture2D(noiseTex,st*.93).r+fade*(.21*rib-.32*lip));
    roughness=.78;
  }else if(k>50.5&&k<51.5){
    // Wall-mounted electricity meter, glass cover and recessed breaker.
    vec2 p=(st-vec2(.5,.65))*vec2(.69,1.);
    float r=length(p);
    col=mix(paint,vec3(.133,.14,.132),1.-smoothstep(.194,.217,r));
    col=mix(col,vec3(.74,.75,.66),1.-smoothstep(.155,.17,r));
    if(abs(p.x)<.108&&abs(p.y)<.044)col=vec3(.096,.111,.121);
    if(st.y<.295&&abs(p.x)<.22)col=vec3(.112,.123,.127)+.18*step(.62,fract(st.x*7.));
    spec=.47;
    roughness=.28;
  }else if(k>49.5&&k<50.5){
    col*=.86+.23*texture2D(noiseTex,P.xz*.49+P.y).g;
    spec=.25;
    roughness=.41;
  }else if(k>47.5&&k<48.5){
    vec2 coord=vec2(st.x*1.16,P.y);
    mapping=vec4(coord*.87,PAVER,.83);
    float pits=texture2D(paving,coord*.87).r;
    float damp=texture2D(noiseTex,coord*vec2(1.7,.04)).g;
    col*=.55+.72*pits+.186*damp;
    col*=mix(.66,1.,smoothstep(.013,.197,st.y));
    float band=1.-smoothstep(.007,.02+min(.09,d*.00045),abs(fract(P.y*.84)-.5));
    col*=1.-.134*band;
  }else if(k>48.5&&k<49.5){
    mapping=vec4(P.xz*.86,PAVER,.8);
    vec3 grit=texture2D(paving,P.xz*.86).rgb;
    float wear=1.-smoothstep(.001,.038+min(.03,d*.0006),st.y);
    col=paint*(.58+.86*grit)+vec3(.132,.12,.094)*wear;
    col*=.85+.15*smoothstep(0.,.15,st.x);
    roughness=.82;
  }else if(k>14.5&&k<15.5){
    mapping=vec4(P.xz*.32,PAVER,.78);
    col=vec3(.67,.64,.585)*(.7+.5*texture2D(paving,P.xz*.32).r);
  }else if(k>30.5&&k<36.5){
    float phase=mod(signalClock+floor((k-31.)/3.)*18.,36.);
    float activeLens=phase<14.5?2.:phase<17.?1.:0.;
    float on=1.-step(.38,abs(mod(k-31.,3.)-activeLens));
    col*=.175+on*1.28;
    emit=on*2.35;
    spec=.38;
  }else if(k>29.5&&k<30.5){
    vec2 cell=vec2(mod(tag.y,4.),11.-floor(tag.y*.25));
    vec2 uv=(cell*vec2(256.,128.)+vec2(3.)+st*vec2(250.,122.))/vec2(1024.,2048.);
    col=texture2D(streetAtlas,uv+vec2(0.,.25)).rgb;
    emit=.075+.31*col.r;
    spec=.22;
    roughness=.48;
  }else if(k>20.5&&k<21.5){
    mapping=vec4(vec2(st.x,P.y*.23),BARK,.92);
    col*=texture2D(bark,vec2(st.x,P.y*.23)).rgb*1.75;
    col*=.91+.09*sin(P.y*43.);
  }else if(k>21.5&&k<22.5){
    col*=.6+.56*texture2D(noiseTex,P.xz*.42+P.y*.08).g;
    norm=normalize(mix(norm,vec3(0.,1.,0.),.47));
  }else if(k>22.5&&k<23.5){
    vec2 grid=vec2(dot(P.xz,vec2(-norm.z,norm.x)),P.y);
    mapping=vec4(grid*.47,TILE,.9);
    col*=.6+texture2D(tiles,grid*.47).rgb*1.86;
  }else if(k>23.5&&k<24.5){
    mapping=vec4(P.xz*.33+P.y*.07,PAVER,.8);
    col*=.63+texture2D(paving,P.xz*.33+P.y*.07).rgb*.52;
  }else if(k>24.5&&k<25.5){
    float blob=length((st-.5)*2.);
    if(blob>1.)discard;
    col=vec3(.031,.038,.047)+.055*vec3(blob);
  }else if(k>4.5&&k<5.5){
    col*=.5+.64*texture2D(noiseTex,P.xz*.37).r;
  }else if(k>45.5&&k<46.5){
    // Hollow ceramic ventilation blocks (cobogós).
    vec2 frame=abs(fract(st*vec2(7.,2.))-.5);
    float hole=1.-smoothstep(.28,.39,frame.x+frame.y*.8);
    col=mix(paint,vec3(.106,.101,.091),hole);
  }else if(k>44.5&&k<45.5){
    float ridge=tag.y<.5?st.y*22.:tag.y<1.5?st.x*26.:(abs(st.x-.5)+st.y)*17.;
    float fade=1.-smoothstep(.16,.56,fwidth(ridge));
    col=paint*(1.12+fade*(.196*cos(ridge*6.283)-.285*smoothstep(.81,.96,fract(ridge))));
    col*=.79+.21*smoothstep(.0,.11,st.y);
    if(st.y>.765&&st.y<.952){
      float bar=abs(fract(st.x*33.)-.5);
      col=mix(vec3(.083,.118,.136),paint,step(.391,bar));
    }
    if(abs(st.x-.5)<.009||abs(st.y-.738)<.016)col=paint*.72;
    if(abs(st.x-.53)<.011&&abs(st.y-.46)<.063)col=vec3(.748,.724,.624);
    spec=.151;
  }else if(k>43.5&&k<44.5){
    vec4 icon=texture2D(streetAtlas,(vec2(mod(tag.y,8.),2.-floor(tag.y/8.))+st)*vec2(.125,1./24.));
    if(icon.a<.46)discard;
    col=gl_FrontFacing?icon.rgb:vec3(.427,.441,.445);
    spec=.18;
    emit=gl_FrontFacing?.12:0.;
  }else if(k>42.5&&k<43.5){
    float radius=length(st-.5);
    if(radius>.497)discard;
    vec2 uv=(vec2(mod(tag.y,8.),5.-floor(tag.y/8.))+st)*vec2(.125,1./24.);
    float printInk=texture2D(streetAtlas,uv).r;
    col=mix(mix(vec3(.97,.95,.91),vec3(.072),printInk),vec3(.805,.064,.054),smoothstep(.374,.384,radius));
    spec=.25;
    emit=.095;
  }else if(k>41.5&&k<42.5){
    float lamp=1.-smoothstep(.33,.46,length(fract(st)-.5));
    col=mix(vec3(.21),paint,lamp);
    emit=lamp*(1.-day)*3.6;
  }else if(k>40.5&&k<41.5){
    vec2 cell=fract(st);
    float bars=step(.72,cell.x);
    col=mix(paint*.52,vec3(.59,.605,.562),max(bars,step(.81,cell.y)));
  }else if(k>39.5&&k<40.5){
    vec2 seat=fract(st);
    float shell=smoothstep(.02,.13,min(seat.x,1.-seat.x))*smoothstep(.025,.21,seat.y);
    vec2 tile=floor(st);
    float n=fract(sin(dot(tile,vec2(27.4,61.2)))*937.42);
    col=mix(paint*.49,mix(paint,vec3(.93,.96,.9),n*.43),shell);
    if(st.x<1.2)col=vec3(.49+.16*step(.26,seat.y));
  }else if(k>38.5&&k<39.5){
    vec4 interior=displayRoom(norm,normalize(P-cameraPosition),st,paint,tag.y,d);
    gl_FragColor=vec4(aerial(interior.rgb),1.-interior.a);
    return;
  }else if(k>37.5&&k<38.5){
    vec2 tile=fract(st*5.);
    vec2 p=abs(tile-.5);
    float pattern=1.-smoothstep(.045,.07,abs(length(.5-p)-.41));
    col=mix(paint*.95,paint*vec3(.19,.42,.62),pattern);
    col=mix(col,vec3(.78),smoothstep(.482,.50,max(p.x,p.y)));
    enamel=.36;spec=.32;
  }else if(k>36.5&&k<37.5){
    vec2 uv=(vec2(mod(tag.y,2.),23.-floor(tag.y*.5))+clamp(st,.009,.991))/vec2(2.,24.);
    col=texture2D(localShops,uv).rgb;
    emit=.29;
  }else if(k>27.5&&k<28.5){
    vec2 uv=vec2(st.x*.8125,(st.y+tag.y)/16.);
    vec3 sign=texture2D(shopAtlas,uv).rgb;
    col=mix(paint*.62,vec3(1.,.974,.84),sign.r);
    emit=.17+.52*sign.r;
  }else if(k>28.5&&k<29.5){
    float band=fract(P.y*12.);
    col*=.59+.29*band+.12*smoothstep(.0,.3,band);
    spec=.28;
  }
  #endif
  else if(k>26.5&&k<27.5){emit=.68+braking*2.95;col*=.68+braking*.85;}
  else if(k>.5&&k<1.5){
      if(st.y>.76)col=mix(col,vec3(.045,.156,.395),1.-smoothstep(.046,.061,abs(st.x-.78)));
    spec=.89;enamel=.37;roughness=.215;
  }
  else if(k>1.5&&k<2.5){spec=.7;enamel=.74;roughness=.16;}
  else if(k>2.5&&k<3.5){spec=.53;enamel=.20;roughness=.37;}
  else if(k>3.5&&k<4.5){emit=1.9;}
  if(k<.5&&d<108.){
    vec2 grain=abs(norm.y)>.6?P.xz:vec2(dot(P.xz,vec2(norm.z,-norm.x)),P.y);
    vec3 micro=texture2D(noiseTex,grain*.43).rgb-.5;
    float fade=1.-smoothstep(31.,108.,d);
    norm=normalize(norm+micro*.105*fade);
    col*=1.+.125*micro.g*fade;
  }
  #endif
  vec3 dir=normalize(P-cameraPosition);
  // Negative material codes are tunnel paving. Keep ambient and local
  // lights without sunlight leaking through the mountain.
  float shadow=tag.x<0.?0.:occult(P,norm);
  vec4 lux=radialLight(P);
  float nearMaterial=1.-smoothstep(80.,230.,d);
  mapping.w*=nearMaterial;
  vec2 ra=surfaceDetail(mapping,norm);
  ao*=mix(1.,ra.y,.57);
  #ifdef PAVEMENT
  // Tyre polishing and surface water modify the measured dry finish.
  roughness+=mapping.w*(ra.x-(mapping.z==TAR?.86:.74));
  if(k>=12.5)roughness-=.26*wet;
  #else
  roughness+=mapping.w*(ra.x-.67);
  #endif
  float sheen=0.;
  vec3 result=materialLight(col,norm,shadow,lux,roughness,metalness,max(mapping.w,spec*nearMaterial))*ao;
  #ifndef PAVEMENT
  if(enamel>0.){
    vec3 ref=reflect(dir,norm);
    float grazing=max(0.,1.-abs(dot(dir,norm)));grazing*=grazing;
    sheen=enamel*(.22+.46*grazing);
    // Nearby paint and glass see less sky inside a city block.
    vec3 skyValue=skySample(ref)*(1.-lux.a*.35*(1.-smoothstep(.0,.73,ref.y)));
    #ifdef COUPE
    // Match the sunlit bank in the sky, including drift and sunset colour.
    if(streetReflections>.5&&ref.y>.05&&k<2.5){
      float transmission;
      vec3 clouds=throughClouds(ref,27000.,skyValue,skyValue,12,transmission);
      skyValue=mix(skyValue,clouds,smoothstep(.05,.24,ref.y));
    }
    #endif
    if(enamel>.3)skyValue=streetReflection(ref,norm,d,skyValue,false);
    float skyline=smoothstep(-.18,.25,ref.y);
    vec3 mirror=mix(vec3(.144,.176,.184),skyValue,skyline);
    if(k<1.5){
      vec3 clearcoat=mix(vec3(.051,.081,.11),skyValue,smoothstep(-.06,.04,ref.y));
      result+=clearcoat*(.054+.14*grazing)*day;
      result*=.97+.08*texture2D(noiseTex,P.xz*2.4).b;
    }
    result=mix(result,mirror*mix(.35,1.,day),enamel*(.39+.56*grazing));
    if(k>1.5&&k<2.5)result*=.76;
    #if defined(COUPE) || defined(FLEET)
    if(k>1.5&&k<2.5&&d<32.){
      vec3 seats=cabin(dim,normalize(cabinRay));
      result=mix(result,seats,.47*(1.-grazing)*(1.-smoothstep(16.,32.,d)));
    }
    if(k<2.5){
      // Dielectric topcoat over metallic flakes and dark smoked glass.
      // Keep the grain in panel space as the car moves.
      float glazing=step(1.5,k);
      vec2 panelUV=vec2(dim.x+.7*dim.y,dim.z+.75*dim.y);
      float fleck=texture2D(noiseTex,panelUV*1.62).g-.5;
      float glint=pow(max(0.,dot(ref,sunDir)),520.);
      vec3 key=beamColor*shadow*(1.-weather.x);
      float coat=.031+.54*grazing*grazing;
      vec3 environment=mirror*(.25+.75*day);
      result=sqrt(mix(result*result,environment*environment,coat*(1.-.34*glazing)));
      result+=key*glint*(.85+grazing);
      result*=1.+fleck*.14*(1.-glazing);
    }
    #endif
  }
  #else
  if(norm.y>.4){
    vec2 roadUV=P.xz;
    float dusk=afterDark();
    result+=dusk*lampColor(lux.rgb)*.147;
    if(wet>.01){
      vec2 puddle=texture2D(noiseTex,roadUV*vec2(.025,.054)).rg;
      float textureMask=texture2D(noiseTex,roadUV*.245).b;
      float standing=smoothstep(.45,.624,puddle.x*.52+puddle.y*.20+.28*textureMask);
      float film=mix(.42,1.,standing)*mix(.73,1.,smoothstep(.18,.74,textureMask));
      float align=smoothstep(.002,.66,abs(dot(-dir,norm)));
      float fresnel=((1.-align)*.29+.082+standing*.29)*(.68+.32*standing);
      vec3 ref=reflect(dir,norm);
      vec3 reflection=mix(horizon(ref),skySample(ref)*day,.49)*(1.-lux.a*.52);
      float weight=1.-smoothstep(.5,2.76,abs(P.y-wetPlane));
      if(weight>.001){
        vec4 q=wetVP*vec4(P.x,wetPlane,P.z,1.);
        if(q.w>.01){
          vec2 proj=q.xy/q.w*.5+.5;
          vec2 grit=texture2D(noiseTex,roadUV*.92).rg-.5;
          vec2 rough=norm.xz*(.168-.132*standing)+(.018*(puddle-.5)+.016*grit)*(1.-standing);
          vec2 sides=max(abs(proj-.5),abs(proj+rough-.5));
          float fade=1.-smoothstep(.4,.49,max(sides.x,sides.y));
          if(fade>.001){
            vec3 geometry=texture2D(wetMirror,proj+rough).rgb;
            reflection=mix(reflection,geometry,weight*fade);
          }
        }
      }
      result*=1.-.42*wet;
      sheen=film*wet*fresnel*(k<12.5?.85:.52);
      result=mix(result,reflection,mix(.63,1.,film)*wet*fresnel*(k<12.5?.83:.48));
      result+=wet*lampColor(lux.rgb)*(.08+standing*.21)*dusk;
      if(weather.z>.1&&d<21.&&standing>.01){
        vec2 u=P.xz*2.3;
        vec3 seed=textureLod(noiseTex,(floor(u)+.5)/512.,0.).rgb;
        float phase=fract(seed.b*91.+clock*2.);
        vec2 center=.32+.36*fract(seed.rg*47.);
        float fall=length(fract(u)-center)-phase*.31;
        float ripple=(1.-smoothstep(.005,.045,abs(fall)))*(1.-phase)*standing*(1.-smoothstep(4.,21.,d));
        result+=ripple*(.064+.152*day+.34*dusk*lampColor(lux.rgb));
      }
    }
  }
  #endif
  result+=emit*col*(1.-.69*day);
  if(windowMask>.001){
    vec4 pane=windowGlass(result,norm,dir,d,windowMask,coating,shadow);
    result=pane.rgb;
    sheen=pane.a;
  }
  gl_FragColor=vec4(aerial(result),1.-clamp(sheen,0.,.62));
}`
export function physical(uniforms: Record<string, T.IUniform>, pavement = false, landmark = false) {
  return new T.ShaderMaterial({
    defines: pavement ? { PAVEMENT: 1 } : landmark ? { LANDMARK: 1 } : {},
    uniforms,
    vertexShader: vertex,
    fragmentShader: fragment,
    side: T.DoubleSide,
  })
}
// One uniform entry per URL for the page lifetime. physical() is called
// twice (material + pavement) over the same shared uniforms, and any
// repeat surfaces() call must return the SAME entry objects materials
// already captured: a retry that minted a fresh entry would never reach
// existing materials (shared-uniforms invariant). So loads and retries
// mutate entry.value in place, and every caller's onLoaded fires when
// the texture is resident — including cache hits, where no load callback
// would otherwise run and render-on-demand might keep a stale frame.
// Canvas atlases below stay per-call: they are mutated by writeShops /
// writeSigns, so they are not shared through this cache.
type TextureSlot = {
  entry: T.IUniform
  placeholder?: T.DataTexture
  loading: boolean
  loaded: boolean
  attempts: number
  waiters: Set<() => void>
  configure?: (texture: T.Texture) => void
  // Set once the .ktx2 variant has failed (missing file, transcoder
  // error, unsupported GPU format): retries then go straight to the
  // original JPG/WebP/PNG instead of re-404ing every attempt.
  ktx2Failed?: boolean
}
const textureSlots = new Map<string, TextureSlot>()
const textureWarned = new Set<string>()
// KTX2/Basis variants live beside the originals (materials/<name>.ktx2,
// same ?v= stamp via asset()). ETC1S/UASTC transcode in a worker to
// ASTC on Mali/Apple, BC7 on desktop, ETC2 on older Android: the
// ~272 MB RGBA8 texture floor drops to roughly a quarter and fragment
// texture bandwidth with it. Any failure — file not encoded yet, WASM
// transcoder unavailable, no supported compressed format — falls back
// to the original image inside the same slot attempt, so the entry
// machinery and its retry/backoff contract are unchanged.
let ktx2Loader: KTX2Loader | undefined
let ktx2Usable: boolean | undefined
function ktx2(): KTX2Loader | undefined {
  if (ktx2Usable !== undefined) return ktx2Usable ? ktx2Loader : undefined
  ktx2Usable = false
  try {
    // detectSupport() only reads renderer.extensions.has/get, so probe
    // a throwaway WebGL2 context instead of changing surfaces()'s
    // signature (world.ts constructs the renderer after surfaces()).
    // The probe context is released immediately; the real renderer
    // exposes the same extension set on the same GPU.
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')
    if (!gl) return undefined
    // Without ASTC/ETC2/BC7 the transcoder would silently fall back to
    // RGBA32 — full RGBA8 VRAM plus transcode CPU, worse than just
    // loading the originals. Treat that as KTX2-unusable.
    const compressed =
      gl.getExtension('WEBGL_compressed_texture_astc') ||
      gl.getExtension('WEBGL_compressed_texture_etc') ||
      gl.getExtension('EXT_texture_compression_bptc')
    if (!compressed) {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      console.warn('KTX2 unavailable (no ASTC/ETC2/BC7), using original textures')
      return undefined
    }
    const extensions = {
      has: (name: string) => gl.getExtension(name) !== null,
      get: (name: string) => gl.getExtension(name),
    }
    const loader = new KTX2Loader()
    // No setTranscoderPath: three r187 resolves basis_transcoder.js/.wasm
    // via new URL(..., import.meta.url), which Vite emits as hashed
    // assets beside the bundle — no public/ copies to keep in sync.
    loader.detectSupport({ extensions } as Parameters<KTX2Loader['detectSupport']>[0])
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    ktx2Loader = loader
    ktx2Usable = true
    return loader
  } catch (err) {
    console.warn('KTX2 unavailable, using original textures', err)
    return undefined
  }
}
const ktx2Url = (url: string) => url.replace(/\.(jpe?g|webp|png)(\?|$)/i, '.ktx2$2')
function loadSlot(url: string, slot: TextureSlot) {
  if (slot.loading || slot.loaded) return
  slot.loading = true
  slot.attempts++
  const succeed = (texture: T.Texture) => {
    slot.loading = false
    slot.loaded = true
    slot.configure?.(texture)
    slot.entry.value = texture
    slot.placeholder?.dispose()
    slot.placeholder = undefined
    for (const waiter of slot.waiters) waiter()
    slot.waiters.clear()
  }
  const fail = (err: unknown) => {
    slot.loading = false
    if (!textureWarned.has(url)) {
      textureWarned.add(url)
      console.warn('material texture failed', url, err)
    }
    // Retry into the same entry with backoff; waiters stay queued so
    // their onLoaded still fires when a retry finally lands.
    if (slot.attempts < 4)
      setTimeout(() => loadSlot(url, slot), 2000 * slot.attempts)
  }
  const loadOriginal = () => {
    const texture = new T.TextureLoader().load(url, () => succeed(texture), undefined, (err) => {
      texture.dispose()
      fail(err)
    })
    slot.configure?.(texture)
  }
  const loader = slot.ktx2Failed ? undefined : ktx2()
  if (!loader) {
    loadOriginal()
    return
  }
  loader.load(
    ktx2Url(url),
    (texture) => succeed(texture),
    undefined,
    () => {
      // Missing .ktx2 (not yet encoded) or transcoder failure: mark
      // the slot and fall back within this same attempt.
      slot.ktx2Failed = true
      loadOriginal()
    },
  )
}
function textureEntry(
  url: string,
  onLoaded: () => void,
  configure?: (texture: T.Texture) => void,
) {
  let slot = textureSlots.get(url)
  if (!slot) {
    slot = {
      entry: { value: null },
      loading: false,
      loaded: false,
      attempts: 0,
      waiters: new Set(),
      configure,
    }
    textureSlots.set(url, slot)
  }
  if (configure) slot.configure = configure
  if (slot.loaded) onLoaded()
  else {
    slot.waiters.add(onLoaded)
    loadSlot(url, slot)
  }
  return slot.entry
}
// Shop-interior atlases are ~6.8 MB of PNG/WebP that only shopfronts and
// facade windows sample, yet surfaces() runs at World construction, so
// eager loading made them compete with the critical startup path
// (region/horizon/city atlas). Defer them to idle time behind a 1x1
// placeholder in the shared entry; only entry.value mutates when the
// real texture arrives, and a failed load retries into that same entry
// instead of orphaning the placeholder in existing materials. Until
// then shop windows sample the placeholder, no worse than the
// incomplete-texture black they showed while loading eagerly.
function lazyTexture(
  url: string,
  onLoaded: () => void,
  placeholderColor: [number, number, number, number] = [24, 24, 24, 255],
  configure?: (texture: T.Texture) => void,
) {
  let slot = textureSlots.get(url)
  if (!slot) {
    const placeholder = new T.DataTexture(new Uint8Array(placeholderColor), 1, 1)
    placeholder.needsUpdate = true
    slot = {
      entry: { value: placeholder },
      placeholder,
      loading: false,
      loaded: false,
      attempts: 0,
      waiters: new Set(),
      configure,
    }
    textureSlots.set(url, slot)
    const start = () => loadSlot(url, slot!)
    if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 1500 })
    else setTimeout(start, 500)
  }
  if (configure) slot.configure = configure
  if (slot.loaded) onLoaded()
  else slot.waiters.add(onLoaded)
  return slot.entry
}
const lazyShopTexture = (url: string, onLoaded: () => void) => lazyTexture(url, onLoaded)
export function surfaces(onLoaded: () => void) {
  const result: Record<string, T.IUniform> = {}
  // Generic Portuguese storefront categories, with no claim about occupants.
  const atlas = document.createElement('canvas')
  atlas.width = 1024
  atlas.height = 2048
  const c = atlas.getContext('2d')!
  c.fillStyle = 'black'
  c.fillRect(0, 0, 1024, 2048)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = 'white'
  const names = [
    'P A D A R I A',
    'FARMÁCIA +',
    'BOTECO',
    'L I V R A R I A',
    'SUCOS  &  AÇAÍ',
    'CAFÉ',
    'LANCHONETE',
    'MERCADO',
    'FLORES',
    'C O C O   G E L A D O',
    'QUITANDA',
    'PIZZARIA',
    'G E L A T O',
    'M O D A',
    'RESTAURANTE',
    'BARBEARIA',
  ]
  c.save()
  c.scale(.8125, 1)
  names.forEach((name, i) => {
    c.font = i % 5 === 0 ? 'italic 700 94px Georgia' : 'bold 86px Arial'
    const y = 2048 - (i + 0.5) * 128
    c.fillText(name, 512, y + 5, 878)
    c.fillRect(18, y - 44, 4, 88)
    c.fillRect(1002, y - 44, 4, 88)
  })
  c.restore()
  // Reserve a narrow column in the existing R8 atlas, no extra sampler.
  const captions = [
    'TÁXI', 'PONTO DE TÁXI', 'INFORMAÇÕES', 'VOCÊ ESTÁ AQUI',
    'PAPEL', 'PLÁSTICO', 'VIDRO', 'METAL', 'COMLURB', 'RIO',
    'ÁGUA GELADA', 'RECARGA', 'CHUVEIRO', 'BICICLETAS', 'CÂMERA',
    'ÔNIBUS', 'LINHAS', 'PREFERENCIAL', 'SAÍDA', 'GARAGEM',
    'NÃO ESTACIONE', 'ENTREGAS', 'CORREIO', 'GÁS', 'ALUGA-SE', 'VENDE-SE',
    'LIXO ORGÂNICO', 'RECICLÁVEIS', 'CALDO DE CANA', 'MATE GELADO', 'PIX', 'PROMOÇÃO',
  ]
  c.font = 'bold 36px Arial, sans-serif'
  captions.forEach((name, i) => c.fillText(name, 928, i * 64 + 34, 175))
  // shopAtlas is white text on black and the shader reads only .r
  // (physical fragment, k 27.5-28.5), and nothing rewrites this canvas
  // after surfaces() — writeShops targets localShops. Upload it as
  // single-channel R8 (11.2 -> 2.8 MB VRAM): extract the red channel
  // bottom-row-first to reproduce CanvasTexture's flipY=true sampling
  // with a DataTexture (flipY=false), same trick as loadShore.
  // streetAtlas stays RGBA: its icons sample .rgb + .a and writeSigns
  // repaints the canvas per neighbourhood.
  const pixels = c.getImageData(0, 0, 1024, 2048).data
  const red = new Uint8Array(1024 * 2048)
  for (let y = 0; y < 2048; y++) {
    const src = (2047 - y) * 1024 * 4
    const dst = y * 1024
    for (let x = 0; x < 1024; x++) red[dst + x] = pixels[src + x * 4]
  }
  const signs = new T.DataTexture(red, 1024, 2048, T.RedFormat)
  signs.anisotropy = 8
  signs.minFilter = T.LinearMipmapLinearFilter
  signs.magFilter = T.LinearFilter
  signs.generateMipmaps = true
  signs.needsUpdate = true
  result.shopAtlas = { value: signs }
  const local = document.createElement('canvas')
  local.width = 1536
  local.height = 1536
  const tex = new T.CanvasTexture(local)
  tex.anisotropy = 8
  result.localShops = { value: tex }
  const labels = document.createElement('canvas')
  labels.width = 1024
  labels.height = 2048
  const streetAtlas = new T.CanvasTexture(labels)
  streetAtlas.anisotropy = 8
  result.streetAtlas = { value: streetAtlas }
  result.signalClock = { value: 0 }
  result.apartments = textureEntry(asset('materials/apartamentos.webp'), onLoaded)
  result.shopAlt = lazyShopTexture(asset('materials/lojas-alt.webp'), onLoaded)
  result.shopRooms = lazyShopTexture(asset('materials/shop-interiors.png'), onLoaded)
  result.shopSpecialists = lazyShopTexture(asset('materials/shop-specialists.png'), onLoaded)
  for (const name of [
    'asphalt',
    'sand',
    'rock',
    'grass',
    'wall',
    'paving',
    'bark',
    'terracotta',
    'marble',
    'brick',
  ]) {
    const configure = (texture: T.Texture) => {
      texture.wrapS = texture.wrapT = T.RepeatWrapping
      texture.anisotropy = 4
    }
    const key = name === 'rock' ? 'cliffMap' : name.replace('marble', 'tiles')
    result[key] = textureEntry(asset('materials/' + name + '.jpg'), onLoaded, configure)
  }
  // All ten materials share a linear, mipmapped texture. A neutral normal,
  // dry roughness and full visibility keep the first frames usable.
  result.surfaceAtlas = lazyTexture(asset('materials/surface.webp'), onLoaded, [128, 128, 194, 255])
  return result
}

export function writeSigns(texture: T.CanvasTexture, names: string[], captions: Parameters<typeof paintNames>[2] = []) {
  const ctx = texture.image.getContext('2d') as CanvasRenderingContext2D
  paintNames(ctx, names, captions)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // Bottom quarter of the existing atlas contains the regulatory digits.
  if (!texture.userData.plates) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 1536, 1024, 512)
    ctx.fillStyle = '#fff'
    ctx.save()
    ctx.translate(0, 1536)
    ctx.scale(1, 2 / 3)
    for (let i = 0; i < 24; i++) {
      const u = 64 + (i % 8) * 128,
        v = 64 + Math.floor(i / 8) * 128
      ctx.font = 'bold 61px Arial, sans-serif'
      ctx.fillText(String((i + 1) * 5), u, v - 4, 84)
      ctx.font = 'bold 16px Arial, sans-serif'
      ctx.fillText('km/h', u, v + 26)
    }
    ctx.restore()
    paintPlates(ctx)
    texture.userData.plates = true
  }
  texture.needsUpdate = true
}

export function writeShops(texture: T.CanvasTexture, shops: Shop[]) {
  if (!shops.length) return
  const c = texture.image.getContext('2d') as CanvasRenderingContext2D
  const hex = (v: number) => '#' + v.toString(16).padStart(6, '0')
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  shops.forEach((shop, i) => {
    const [bg, fg] = branding(shop)
    const x = (i % 2) * 768,
      y = Math.floor(i / 2) * 64
    const [, , name, kind] = shop
    c.fillStyle = hex(bg)
    c.fillRect(x, y, 768, 64)
    c.fillStyle = hex(fg)
    const serif = ['cafe', 'bakery', 'clothes', 'jewelry', 'beauty'].includes(kind)
    c.font = serif ? 'italic bold 51px Georgia' : 'bold 50px Arial'
    c.fillText(name, x + 384, y + 35, 636)
    if (kind === 'pharmacy') {
      for (const u of [38, 730]) {
        c.fillRect(x + u - 6, y + 12, 12, 40)
        c.fillRect(x + u - 20, y + 26, 40, 12)
      }
    } else if (serif) {
      c.fillRect(x + 24, y + 8, 720, 1)
      c.fillRect(x + 24, y + 55, 720, 1)
    }
  })
  texture.needsUpdate = true
}
