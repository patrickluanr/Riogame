// RGB is unused on the glass quads. Pack actual aperture dimensions and a
// stable shop-specific finish here instead of another per-vertex attribute.
export function aperture(width: number, height: number, seed: number) {
  return (Math.round(width * 32) << 16) | (Math.round(height * 64) << 8) | (seed & 255)
}

export const fixtureBox = /*glsl*/ `
// Finite fixture intersection, including the visible end caps and worktop.
float fixtureBoxHit(vec3 origin,vec3 inverseRay,vec3 center,vec3 halfSize,out vec3 normal){
  vec3 delta=(center-origin)*inverseRay,reach=halfSize*abs(inverseRay);
  vec3 a=delta-reach,b=delta+reach;
  float first=max(max(a.x,a.y),a.z);
  float last=min(min(b.x,b.y),b.z);
  normal=step(vec3(first),a)*(-sign(inverseRay));
  return (last>first&&first>.001)?first:10000.;
}
`

// Room coordinates in metres. The camera ray enters at z=0. The picture is
// only a continuation beyond the back of the modeled retail area.
export const showroom = /*glsl*/ `
#ifndef PAVEMENT
float shopHash(vec2 key){
  vec3 p=fract(vec3(key.xyx)*vec3(.1011,.11369,.13787));
  p+=dot(p,p.yzx+19.17);
  return fract((p.x+p.y)*p.z);
}
vec3 shopDetail(float slot, vec2 q,float lod){
  vec2 tile=vec2(mod(slot,4.),3.-mod(floor(slot*.25),4.));
  float gap=.022+.003*exp2(lod);
  vec2 uv=(tile+clamp(q,gap,1.-gap))*.25;
  if(slot>31.5)return textureLod(shopAlt,uv,lod).rgb;
  return slot<15.5?textureLod(shopRooms,uv,lod).rgb:textureLod(shopSpecialists,uv,lod).rgb;
}
${fixtureBox}
vec3 displayRoom(vec3 normal,vec3 eyeRay,vec2 uv,vec3 code,float slot,float dist){
  // Varying interpolation can shift an integral atlas index across a row boundary.
  slot=floor(slot+.5);
  vec2 size=code.rg*vec2(255./32.,255./64.);
  float variation=floor(code.b*255.+.5)/255.;
  vec3 plan=fract(variation*vec3(53.79,109.17,37.81));
  float artwork=slot<15.5&&plan.x<.5?slot+32.:slot;
  bool cool=slot==1.||slot==7.||slot==16.||slot==23.||slot==24.||slot==25.||slot==28.;
  bool shelves=cool||slot==3.||slot==18.||slot==20.||slot==21.||slot==31.;
  bool cafe=slot==2.||slot==5.||slot==11.||slot==14.;
  bool counter=slot==0.||slot==4.||slot==12.||slot==30.;
  bool market=slot==8.||slot==10.;
  bool cash=slot==16.;
  float depth=clamp(size.y*(.84+variation*.42)+(shelves?.91:.21),1.88,4.54);
  float handed=plan.y<.5?1.:-1.;
  vec3 origin=vec3(size*uv,0.);
  vec3 tangent=vec3(normal.z,0.,-normal.x);
  vec3 ray=vec3(dot(eyeRay,tangent),eyeRay.y,max(.003,-dot(eyeRay,normal)));
  vec3 inv=mix(vec3(-1.),vec3(1.),step(vec3(0.),ray))/max(vec3(.0001),abs(ray));
  vec3 endT=(mix(vec3(0.),vec3(size,depth),step(vec3(0.),ray))-origin)*inv;
  float t=min(endT.x,min(endT.y,endT.z));
  vec3 p=origin+ray*t;
  float lod=clamp(log2(1.+dist*.17),0.,3.);
  vec3 accent=cool?vec3(.185,.4,.47):mix(vec3(.482,.225,.109),vec3(.106,.28,.245),variation);
  vec3 lamp=cool?vec3(.89,.966,1.):vec3(1.,.846,.642);
  bool service=slot==16.||slot==23.||slot==24.||slot==25.||slot==26.;
  float barWidth=min(size.x*.225,1.08);
  float barX=size.x*.5+handed*(size.x*.5-barWidth*.5-.055);
  float seatX=barX-handed*(barWidth*.5+.39);
  lamp=mix(lamp,vec3(1.,.97,.945),plan.z*.52);
  float exposure=.83+.1*day+.11*variation;
  vec3 color;
  if(t==endT.z){
    vec2 q=p.xy/size;
    // Vary framing independently of the category and preserve sign lettering.
    q=mix(q,vec2(plan.y,.56),.2*plan.z);
    color=shopDetail(artwork,q,lod)*exposure;
    color*=.73+.27*smoothstep(.0,.09,min(q.x,1.-q.x));
  }else if(t==endT.y){
    vec2 grid=p.xz;
    if(ray.y<0.){
      // Reflected ceiling light in ceramic floors and café wood strips.
      vec2 cell=fract(grid*(cafe?vec2(5.,.69):vec2(1.9)));
      float seam=min(min(cell.x,cell.y),min(1.-cell.x,1.-cell.y));
      float noise=textureLod(noiseTex,grid*vec2(.5,.044),lod).g;
      color=cafe?vec3(.55,.345,.2)*(.78+.42*noise):vec3(.69,.682,.608)*(.89+.18*noise);
      if(slot==6.||slot==15.)color*=.46+.54*mod(floor(grid.x*1.9)+floor(grid.y*1.9),2.);
      color*=.79+.21*smoothstep(.001,.018,seam);
      color*=.76+.39*textureLod(paving,grid*.36,lod).g;
      // Contact shade at the base of the display cabinets and soft reflection.
      float low=min(p.x,size.x-p.x);
      float feet=smoothstep(.21,.41,p.z)*(1.-smoothstep(2.45,3.19,p.z));
      float contact=cafe||cash?abs(p.x-barX)-barWidth*.5:low-min(size.x*.22,1.04);
      color*=1.-.47*feet*(1.-smoothstep(-.08,.35,contact));
      if(cafe){
        vec2 foot=p.xz-vec2(seatX,1.23);
        foot.y=abs(foot.y)-.43;
        color*=1.-.58*exp(-dot(foot,foot)*18.);
      }
      color=mix(color,shopDetail(artwork,vec2(p.x/size.x,.13+.29*(depth-p.z)),3.),.17);
      vec2 spec=fract((p.xz+ray.xz*size.y/max(abs(ray.y),.1))*.64)-.5;
      color+=.13*lamp*exp(-dot(spec,spec)*23.);
      color*=.66+.28*smoothstep(.0,.5,min(p.x,size.x-p.x));
    }else{
      vec2 l=fract(grid/vec2(size.x*.5,1.55))-.5;
      float radius=length(l*vec2(size.x*.5,1.55));
      float fixture=cool?max(abs(l.x)*.5,abs(l.y)*2.):radius;
      color=lamp*(.48+.21*exp(-radius*radius*5.)+.83*(1.-smoothstep(.07,.106,fixture)));
      color*=.81+.19*smoothstep(0.,.2,min(p.x,size.x-p.x));
    }
  }else{
    vec2 wall=vec2(p.z,p.y);
    if(ray.x<0.)wall.x=depth-wall.x;
    float v=p.y/size.y;
    color=mix(accent,vec3(.84,.777,.666),smoothstep(.32,.34,v));
    if(p.z>.22&&p.z<depth-.045&&v>.12&&v<.82){
      if(!service && (shelves||ray.x*handed<0.)){
        vec2 shelf=vec2(wall.x*3.65,p.y*2.57);
        vec2 f=fract(shelf);
        vec2 id=floor(shelf);
        float r=shopHash(id+variation);
        vec2 art=vec2(.035+.273*fract(wall.x/max(depth*.5,.75)),.126+.741*v);
        if(ray.x>0.)art.x=1.-art.x;
        color=shopDetail(artwork,art,lod);
        float trim=step(f.y,.082);
        color*=.62+.44*(1.-f.y);
        color=mix(color,vec3(.88,.807,.665),trim);
        color*=.67+.33*smoothstep(0.,.036,f.x);
        color+=lamp*.21*smoothstep(.72,.94,f.y)*(.76+.24*r);
      }else{
        vec2 a=abs(vec2(wall.x/depth-.51,v-.56));
        float panel=max(a.x*1.39,a.y*1.96);
        if(panel<.409)color=panel>.377?vec3(.159,.116,.067):shopDetail(artwork,vec2(.17+.68*wall.x/depth,v),lod);
      }
    }
    color*=lamp*(.57+.38*smoothstep(.0,.43,p.y))*(.83+.17*cos(wall.x*3.8));
    if(p.z<.145)color=vec3(.165,.193,.183);
  }
  // The two foreground displays have independent depth and can obscure
  // merchandise on the walls and at the back from different eye positions.
  if(dist<62.){
    for(int i=0;i<2;i++){
      if((cafe||cash||plan.z<.21)&&i==1)break;
      float side=i==0?handed:-handed;
      float span=min(size.x*(i==0?.232:.18),1.19);
      float height=i==0?(shelves&&!service?1.31:1.02):(cafe?.76:.86);
      float reach=min(depth*.39,1.14);
      if(cafe){span=barWidth;height=1.05;}
      if(cash){span=min(1.04,size.x*.28);height=min(1.89,size.y*.89);reach=.46;}
      if(market)height=i==0?.84:.63;
      if(counter&&i==1){reach=.56;height=.97;}
      if(counter&&i==0)height=1.16;
      float start=cafe?.38:(i==0?.24+.45*plan.x:.54+.63*plan.y);
      // A transverse display island leaves an aisle on the other side.
      bool island=i==1&&plan.z>.56&&size.x>2.52;
      if(island){span=size.x*(.37+.12*plan.x);reach=.31;height*=.9;}
      if(cash)start=.63+variation*.36;
      reach=min(reach,(depth-start)*.5);
      vec3 center=vec3(size.x*.5+side*(size.x*.5-span*.5-(island?.25:.055)),height*.5,reach+start);
      vec3 n;
      float hit=fixtureBoxHit(origin,inv,center,vec3(span*.5,height*.5,reach),n);
      if(hit>=t)continue;
      t=hit;
      vec3 point=origin+ray*hit;
      vec3 surface=accent;
      float h=point.y;
      float sx=abs(n.x)>.5?point.z:point.x;
      if(cash){
        vec2 q=vec2((point.x-center.x)/span,h/height);
        surface=mix(vec3(.65,.67,.66),vec3(.92,.416,.078),smoothstep(.81,.825,q.y));
        if(n.z<-.5){
          vec2 screen=abs(q-vec2(-.039,.672));
          if(abs(q.x)<.435&&q.y>.394&&q.y<.81)surface=vec3(.109,.131,.149);
          if(screen.x<.256&&screen.y<.104){
            surface=vec3(.098,.435,.698)+vec3(.14)*q.y;
            if(screen.y<.069&&screen.x<.199&&fract(q.y*28.)>.28)surface=vec3(.878,.911,.958);
          }
          if(abs(q.x-.344)<.056&&abs(q.y-.529)<.018)surface=vec3(.31,.986,.42);
          if(abs(q.x)<.213&&abs(q.y-.359)<.013)surface=vec3(.039);
          if(abs(q.x)<.16&&abs(q.y-.474)<.06)
            surface=vec3(.24+.37*step(.16,fract(q.x*12.5))*step(.18,fract(q.y*31.)));
          if(q.y<.071)surface*=.28;
        }else surface*=.76;
      }else if(market){
        vec2 q=vec2(point.x-center.x,point.z-center.z);
        if(n.y>.5&&abs(q.x)<span*.5-.035&&abs(q.y)<reach-.035){
          vec2 fruit=q*10.;
          fruit.x+=step(.5,fract(fruit.y*.5))*.5;
          float seed=shopHash(floor(fruit)+variation);
          vec2 f=fract(fruit)-.5;
          vec3 tint=mix(vec3(.233,.467,.039),vec3(.957,.542,.021),step(.0,q.y)+seed*.18);
          if(i==1)tint=mix(vec3(.822,.127,.055),vec3(.909,.75,.113),step(.0,q.y));
          surface=tint*(.4+.71*smoothstep(.0,.24,.25-dot(f,f))+.16*seed);
          surface+=.23*exp(-dot(f-.13,f-.13)*34.);
        }else{
          surface=vec3(.541,.312,.133)*(.73+.42*textureLod(noiseTex,vec2(sx*.51,h*.095),lod).g);
          if(h<height-.061&&fract(h*6.4)<.17)surface*=.34;
          if(abs(q.y)<.027||abs(q.y)>reach-.062||abs(q.x)>span*.5-.043&&abs(n.z)>.5)surface*=1.37;
        }
      }else if(n.y>.5||height-h<.058){
        surface=mix(vec3(.52,.416,.294),vec3(.893,.872,.806),float(cool||cafe));
        surface*=.81+.28*textureLod(noiseTex,point.xz*.23,lod).b;
        surface*=.8+.46*textureLod(paving,point.xz*.38,lod).g;
        if(height-h>.037)surface*=.53;
        if(n.y>.5){
          vec2 zone=abs(point.xz-center.xz);
          surface+=lamp*.1*pow(max(0.,1.-zone.x*2.),3.);
        }
        surface+=lamp*.2*pow(abs(ray.y),4.);
      }else if(!service && (shelves||i==0)&&h>.19&&height-h>.115&&(!cafe||abs(n.z)<.2)){
        float row=fract((h-.19)/(height-.305)*(shelves?3.:2.));
        vec2 art=vec2(.043+.281*fract(sx*1.25),.177+.62*h/height);
        surface=shopDetail(artwork,art,max(0.,lod-1.))*(.85+.25*row);
        if(abs(n.z)>.5&&!shelves&&!counter)surface=mix(accent,vec3(.18),step(.6,fract(sx*13.)));
        if(fract(sx*1.25)<.042)surface=vec3(.13,.17,.17);
        if(row<.064)surface=vec3(.913,.821,.671);
        if(row>.92)surface+=lamp*.29;
        surface+=.097*smoothstep(.92,.999,fract(sx*.73));
        if(counter){
          // Angled highlights on the glass vitrine.
          float band=fract(sx*.57+h*.17+ray.x*.39);
          surface=mix(surface,vec3(.84,.91,.97),.059+.17*smoothstep(.63,.92,band));
          if(abs(n.z)>.5&&abs(point.x-center.x)>span*.5-.039)surface=vec3(.54,.52,.46);
        }
      }else{
        float groove=smoothstep(.024,.067,fract(sx*13.));
        surface*=.71+.26*groove;
        if(cafe||slot==0.||slot==10.)surface*=vec3(1.4,.75,.44)*(.22+.96*textureLod(noiseTex,vec2(sx*.89,h*.07),lod).r);
        if(service)surface=mix(vec3(.8,.807,.77),vec3(.145,.251,.29),smoothstep(.58,.595,h));
        if(height-h<.11)surface=lamp*.98;
        if(h<.074)surface*=.33;
      }
      surface*=.77+.15*abs(n.x)+.28*max(n.y,0.);
      color=mix(surface,color,smoothstep(44.,62.,dist));
    }
    // Suspended globe lights and two bar stools occupy the near volume.
    // Limit these intersections to the corresponding shop windows up close.
    if(dist<39.&&(cafe||counter)){
      float fade=1.-smoothstep(30.,39.,dist);
      for(int j=0;j<2;j++){
        float z=.8+.86*float(j);
        if(size.y>1.87){
          vec3 bulb=vec3(barX,size.y-.43,z);
          vec3 toBulb=bulb-origin;
          float along=dot(toBulb,ray);
          vec3 off=toBulb-ray*along;
          float r2=dot(off,off);
          if(along<t&&along>.0){
            color+=fade*lamp*.35*exp(-r2*29.);
            if(r2<.0156){
              t=along-sqrt(.0156-r2);
              color=mix(color,off.y<-.058?vec3(.294,.169,.093):vec3(1.38,1.16,.844),fade);
            }
          }
          vec3 n;
          float lead=fixtureBoxHit(origin,inv,bulb+vec3(0.,.27,0.),vec3(.008,.185,.008),n);
          if(lead<t){t=lead;color=mix(color,vec3(.125,.093,.073),fade);}
        }
        if(cafe&&size.x>2.18){
          for(int part=0;part<3;part++){
            float a=part==0?.0:(part==1?.045:.708);
            float b=part==0?.045:(part==1?.708:.795);
            float radius=part==0?.215:(part==1?.034:.203);
            vec2 base=origin.xz-vec2(seatX,z);
            float A=max(.00001,dot(ray.xz,ray.xz)),B=dot(base,ray.xz);
            float disc=B*B-A*(dot(base,base)-radius*radius);
            if(disc<.0)continue;
            vec2 caps=(vec2(a,b)-origin.y)*inv.y;
            float enter=max(min(caps.x,caps.y),(-B-sqrt(disc))/A);
            float leave=min(max(caps.x,caps.y),(-B+sqrt(disc))/A);
            if(enter>.0&&enter<min(leave,t)){
              t=enter;
              vec2 ring=(base+ray.xz*t)/radius;
              float shine=pow(max(0.,1.-abs(ring.x-.42)),12.);
              vec3 finish=part==2?vec3(.603,.172,.088):vec3(.196,.185,.172);
              if(enter==caps.y)finish*=1.35-.25*dot(ring,ring);
              else finish=finish*(.72+.25*ring.x)+shine*(part==2?.14:.63);
              color=mix(color,finish,fade);
            }
          }
        }
      }
    }
  }
  float lip=min(min(uv.x,1.-uv.x)*size.x,min(uv.y,1.-uv.y)*size.y);
  float facing=clamp(ray.z,0.,1.);
  float edge=pow(1.-facing,4.);
  vec3 reflected=reflect(eyeRay,normal);
  vec3 glass=mix(vec3(.136,.176,.177),skySample(reflected),smoothstep(-.13,.35,reflected.y));
  glass=streetReflection(reflected,normal,dist,glass);
  float smudge=textureLod(noiseTex,uv*size*.31,lod).a;
  color*=.59+.41*smoothstep(0.,.096,lip);
  color*=mix(lamp,vec3(1.),.6+.25*day);
  color=mix(color,glass*(.21+.79*day),.056+.76*edge+.034*smudge+.067*day);
  return color+vec3(.024,.031,.029)*(.46+smudge);
}
#endif
`
// Clear section of sidewalk opposite a display window on Rua Vinícius de Moraes.
export const portariaWalk = { x: 24205, z: 7021, yaw: -1.51 }
export const ipanemaWalk = { x: 24206.75, z: 6993.11, yaw: -1.733 }
