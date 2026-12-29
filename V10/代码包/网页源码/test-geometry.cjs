/* V10 回归自测：面阵结构光 + 线激光。运行：node test-geometry.cjs */
'use strict';
const FOV=require('./geometry.js'),G=require('./laser-geometry.js');
let passed=0,failed=0;
function ok(cond,name){if(cond){passed++;console.log('  ✓ '+name);}else{failed++;console.error('  ✗ '+name);}}
function near(a,b,tol,name){ok(Number.isFinite(a)&&Math.abs(a-b)<=tol,name+'（'+a+' ≈ '+b+'）');}
function throws(fn,name){try{fn();failed++;console.error('  ✗ 应报错但未报错：'+name);}catch(e){passed++;console.log('  ✓ '+name);}}
const clone=x=>JSON.parse(JSON.stringify(x));

console.log('== 面阵结构光 ==');
{
 const s=clone(FOV.defaults);
 Object.assign(s.camera,{f:8,yaw:60});
 Object.assign(s.roi,{rw:1024,rx:512});
 s.projector.yaw=0;s.baseline=199.19;
 const r=FOV.solve(s);
 ok(r.camera.unbounded&&r.camera.points.length===0&&r.camera.metrics.area===null,'全幅越过平面时不伪造完整 Sensor 包络');
 near(r.metrics.width,62.4285714285714,1e-9,'有限 ROI 与光机共同宽度');
 near(r.metrics.height,35.3214285714286,1e-9,'有限 ROI 与光机共同高度');
 s.pixelMode='tilted';
 ok(FOV.pixelSampling(s,r).devices[0].samples.every(p=>p.x>0&&p.y>0),'全幅无界时有限 ROI 仍有像素间距');
 Object.assign(s.roi,{rw:s.roi.nx,rx:0});
 throws(()=>FOV.solve(s),'参与计算的 ROI 越过平面时拒绝求解');
 const stereo=clone(FOV.defaults.setups.stereo);stereo.scene='stereo';
 Object.assign(stereo.camera2,{f:8,yaw:-60});Object.assign(stereo.roi2,{rw:1024,rx:512});
 const binocular=FOV.solve(stereo);
 ok(binocular.camera2.unbounded&&binocular.camera2.metrics.area===null&&binocular.active2.metrics.area>0,'双目右眼平移后保留全幅无界标记及有效 ROI');
 const calibrated=clone(FOV.defaults);
 Object.assign(calibrated.camera,{model:'magnification',f:null});
 near(FOV.solve(calibrated).active.metrics.width,calibrated.camera.w/calibrated.camera.mag,1e-9,'已知参考倍率允许名义焦距留空');
 calibrated.camera.model='pinhole';
 throws(()=>FOV.solve(calibrated),'针孔模型仍要求有效焦距');
}
{
 const s=clone(FOV.defaults);
 delete s.depthRange;
 ok(FOV.solveWorkPlanes(s).planes.length===1,'旧方案未设近远端时只计算名义平面');
 s.depthRange={near:'90',far:'145',selected:'middle'};
 const {planes,errors}=FOV.solveWorkPlanes(s);
 ok(planes.map(p=>p.key).join(',')==='near,middle,far'&&!Object.keys(errors).length,'按近中远返回三个有效截面');
 near(planes[0].result.camera.metrics.width,90*s.camera.w/s.camera.f,1e-9,'近端相机视野按实际距离缩小');
 near(planes[2].result.camera.metrics.width,145*s.camera.w/s.camera.f,1e-9,'远端相机视野按实际距离增大');
 ok(planes.every(p=>JSON.stringify(p.result.projector.pos)===JSON.stringify(planes[1].result.projector.pos)),'切换截面时光机光心位置固定');
 s.camera.yaw=16;
 s.camera.originOffset=6;
 s.camera.model='thin';
 const tilted=FOV.solveWorkPlanes(s).planes;
 const c=-FOV.basis(s.camera).axis[2];
 near(planes[1].wd,115,1e-9,'不对称近远端的平均值不影响名义 WD');
 s.plane=17;
 const nominal=FOV.solveWorkPlanes(s).planes[1];
 ok(nominal.z===0&&nominal.label==='名义工作平面','旧截面偏移不改变名义平面的 Z=0');
 near(nominal.wd,s.camera.wd/c,1e-9,'名义垂距按倾角换算沿轴 WD');
 s.wdMode='axis';
 const axis=FOV.solveWorkPlanes(s).planes;
 ok(axis[0].z>0&&axis[2].z<0,'近远端分别位于名义平面两侧');
 near(axis[1].wd,s.camera.wd,1e-9,'轴向模式名义 WD 与相机参考 WD 相同');
 s.wdMode='normal';
 s.plane=0;
 near(tilted[0].z,(s.camera.wd/c-90)*c,1e-9,'倾斜相机近端按镜头前端沿轴距离换算 Z');
 near(tilted[2].result.camera.axisWD-6,145,1e-9,'光心后移时远端输入仍以镜头前端为基准');
 ok(tilted.every(p=>p.result.optical.effectiveF===tilted[1].result.optical.effectiveF),'选平面保持薄透镜参考对焦设置');
 s.depthRange.near='140';
 const partial=FOV.solveWorkPlanes(s);
 ok(partial.errors.near&&partial.planes.map(p=>p.key).join(',')==='middle,far','近端顺序不合法时仍保留名义和远端结果');
 s.depthRange.near='0';
 ok(FOV.solveWorkPlanes(s).errors.near,'显式输入零距离时提示无效');
 s.scene='stereo';
 Object.assign(s,clone(s.setups.stereo));
 s.depthRange={near:'100',far:'160',selected:'middle'};
 const stereo=FOV.solveWorkPlanes(s).planes;
 ok(stereo.length===3&&stereo.every(p=>p.result.camera2&&p.result.projector),'双目三截面保留两台相机和中置光机');
}
{
 const s=clone(FOV.defaults),r=FOV.solve(s);
 near(r.metrics.area,1536,1e-6,'单目默认重合面积 51.2×30');
 near(r.cameraCoverage,1,1e-12,'单目默认 ROI 全覆盖');
 const eff={...s.camera,f:r.optical.effectiveF};
 // 视场角独立公式（含偏心），与 fovAngles / footprint.angles 双口径一致
 const dev={...eff,ox:1,oy:-.5};
 const deg=x=>x*180/Math.PI,ex=deg(Math.atan((dev.w/2+dev.ox)/dev.f)+Math.atan((dev.w/2-dev.ox)/dev.f));
 const fa=FOV.fovAngles(dev);
 near(fa.x,ex,1e-9,'fovAngles 含偏心独立公式');
 const fr=FOV.footprint(dev,[0,0,115],0);
 near(fr.angles[0],fa.x,1e-12,'footprint.angles 与 fovAngles 已统一');
 const roi={...s.roi,rw:1024,rh:600,rx:512,ry:300};
 const ar=FOV.fovAngles(eff,roi);
 ok(ar.x<fa.x&&ar.y<fa.y,'ROI 视场角小于全幅');
 const ps=FOV.pixelSpan(eff,r.camera.pos,s.plane,r.overlap,s.roi.nx,s.roi.ny);
 near(ps.x,2048,1e-6,'共同视野占用像素 X=全幅');
 near(ps.y,1200,1e-6,'共同视野占用像素 Y=全幅');
 const st=clone(FOV.defaults);st.scene='stereo';Object.assign(st,clone(st.setups.stereo));
 const rs=FOV.solve(st);
 ok(rs.overlap.length>=3&&rs.metrics.area>0,'双目默认存在共同视野');
 const pl=FOV.pixelSpan({...st.camera,f:rs.optical.effectiveF},rs.camera.pos,st.plane,rs.overlap,st.roi.nx,st.roi.ny);
 const pr=FOV.pixelSpan({...rs.rightDevice,f:rs.optical2.effectiveF},rs.camera2.pos,st.plane,rs.overlap,st.roi2.nx,st.roi2.ny);
 near(pl.x,pr.x,1e-6,'双目对称方案左右占用像素一致');
 near(pl.y,pr.y,1e-6,'双目对称方案左右占用像素 Y 一致');
 ok(FOV.pixelSpan(eff,r.camera.pos,s.plane,[],2048,1200).x===0,'空重合返回 0');
}

console.log('== 鼠标位置的归一化视场 ==');
{
 // 8 × 6 mm、正视倍率 0.1，物方半对角线 50 mm。
 const d={...FOV.defaults.camera,w:8,h:6,f:10},pos=[0,0,100];
 const roi={nx:800,ny:600,rx:0,ry:0,rw:400,rh:300};
 const read=(pt,crop=null)=>FOV.fieldAt(d,pos,0,pt,crop);
 near(read([0,0]).field,0,0,'光轴对应零视场');
 near(read([40,0]).field,.8,1e-12,'长边方向以半对角线归一');
 near(read([0,30]).field,.6,1e-12,'短边方向以半对角线归一');
 const off=read([0,31]);
 ok(!off.inside&&!off.inROI&&off.field<1,'矩形外的点即使径向视场小于 1 也不可见');
 ok(read([40+1e-8,30]).inside&&!read([40.001,30]).inside,'边缘允许数值舍入误差');
 const upper=read([-20,15],roi),lower=read([-20,-15],roi);
 near(upper.field,.5,1e-12,'ROI 开窗不重定标');
 ok(upper.inside&&upper.inROI&&lower.inside&&!lower.inROI&&lower.field===upper.field,'ROI 以左上为原点，区分全幅内和开窗内');
 ok(read([-40,30],roi).inROI&&read([0,0],roi).inROI&&!read([1,1],roi).inROI,'ROI 两侧边界计入有效画幅');
 const shifted={...d,ox:1,oy:-.5};
 near(FOV.fieldAt(shifted,pos,0,[0,0]).field,0,0,'偏心时保留光轴零点');
 const corner=FOV.fieldAt(shifted,pos,0,[50,-35]);
 ok(corner.inside&&corner.inROI&&corner.field>1&&!FOV.fieldAt(shifted,pos,0,[0,28]).inside,'偏心时按真实画幅判断，可见点的归一化视场可大于 1');
 const oblique={...shifted,yaw:28,pitch:8,roll:-14};
 const window=FOV.footprint(oblique,pos,5,roi);
 ok(window.points.every(p=>FOV.fieldAt(oblique,pos,5,p,roi).inROI),'倾斜偏心开窗的四角反算仍在 ROI 上');
 const back={...d,yaw:45};
 for(const x of [-100,-150]){
  const h=FOV.fieldAt(back,pos,0,[x,0]);
  ok(h.field===null&&!h.inside&&!h.inROI,'平行或背向光线没有有效视场，X='+x);
 }
 throws(()=>FOV.pixelSpan(back,pos,0,[[-150,0]],800,600),'无效深度保持原像素统计报错');
}
{
 const s=clone(FOV.defaults);
 s.baseline=160;s.camera.wd=265;
 Object.assign(s.projector,{model:'magnification',mag:.0226,magWD:300,w:6.912,h:3.888,yaw:-28});
 s.depthRange={near:'245',far:'285',selected:'middle'};
 const projector=FOV.projectorOptics(s.projector);
 for(const {result:r,z,key} of FOV.solveWorkPlanes(s).planes){
  const cam={...s.camera,f:r.optical.effectiveF};
  for(const [name,d,frame] of [['相机',cam,r.camera],['光机',projector,r.projector]]){
   near(FOV.fieldAt(d,frame.pos,z,frame.axisHit).field,0,1e-12,key+name+'光轴零视场');
   ok(frame.points.every(p=>{
    const h=FOV.fieldAt(d,frame.pos,z,p);
    return h.inside&&h.inROI&&Math.abs(h.field-1)<1e-12;
   }),key+name+'全幅四角反算为 1 视场');
  }
  if(key==='middle'){
   near(FOV.fieldAt(cam,r.camera.pos,z,[40,20]).field,.6540889515592625,1e-12,'示例物方点相机视场');
   near(FOV.fieldAt(projector,r.projector.pos,z,[40,20]).field,.1602835999796274,1e-12,'示例物方点斜投光机视场');
  }
 }
}

console.log('== 光机参考倍率 ==');
{
 const old={...FOV.defaults.projector,w:6.91,h:4.34,yaw:-28,model:'magnification',magConvention:'projection',mag:.0226,magWD:300};
 const previous=FOV.projectorOptics(old);
 near(old.w*old.magWD/previous.f,.156166,1e-10,'复现旧投影定义误算为 0.16 mm 宽');
 const d=clone(old);
 FOV.normalizeProjectorReference(d);
 const updated=FOV.projectorOptics(d);
 near(updated.f,6.78,1e-12,'修复后参考倍率 0.0226 × 300 mm');
 near(d.w*d.magWD/updated.f,6.91/.0226,1e-10,'参考正投影视野宽 305.75 mm');
 near(d.h*d.magWD/updated.f,4.34/.0226,1e-10,'参考正投影视野高 192.04 mm');
 for(const [value,expected] of [[.0226,.0226],[10,.1],[1,1],[0,0]]){
  const saved={...old,model:'pinhole',mag:value};
  FOV.normalizeProjectorReference(saved);
  FOV.normalizeProjectorReference(saved);
  ok(saved.magConvention==='imaging'&&saved.mag===expected,'隐藏的旧倍率只迁移一次 '+value);
 }
 const imaging={...old,magConvention:'imaging',mag:2};
 FOV.normalizeProjectorReference(imaging);
 near(imaging.mag,2,1e-12,'已按 DMD / 视野定义的倍率大于 1 也不取倒数');
}
{
 const s=clone(FOV.defaults);
 s.baseline=0;
 for(const setup of [s,s.setups.mono,s.setups.stereo]){
  ok(setup.projector.magConvention==='imaging','光机默认采用 DMD 宽 / 正投影视野宽');
 }
 Object.assign(s.projector,{model:'magnification',mag:.1,magWD:115,yaw:0});
 const d=s.projector,original=clone(d),optics=FOV.projectorOptics(d);
 near(optics.f,11.5,1e-12,'参考倍率 0.1 按参考 WD 反算投影尺度');
 near(optics.tr,11.5/d.w,1e-12,'倍率模型的 TR 使用有效投影尺度');
 s.depthRange={near:'90',far:'145',selected:'middle'};
 const {planes}=FOV.solveWorkPlanes(s);
 ok(planes.length===3,'光机参考倍率适用于三个工作截面');
 for(const plane of planes){
  const frame=plane.result.projector;
  const scale=10*plane.wd/115;
  near(frame.metrics.width,d.w*scale,1e-9,plane.label+'正投影宽按沿轴距离缩放');
  near(frame.metrics.height,d.h*scale,1e-9,plane.label+'正投影高按沿轴距离缩放');
  const sampling=FOV.pixelSampling({...s,plane:plane.z},plane.result).devices.find(item=>item.key==='projector');
  near(sampling.normal.x,d.w*scale/d.nx,1e-12,plane.label+'光机像素间距匹配视野');
 }
 ok(JSON.stringify(s.projector)===JSON.stringify(original),'求解光机倍率时保留原 TR 和焦距');
 const projection={...d,magConvention:'projection',mag:10,link:'tr',tr:4};
 near(FOV.solve({...s,projector:projection}).projector.metrics.width,76,1e-9,'旧投影倍率 10 与默认倍率 0.1 得到相同视野，独立于原 TR');
 near(FOV.projectorOptics({...d,magConvention:undefined,mag:.00533927,magWD:1000}).f,5.33927,1e-12,'小数倍率按有效位参与计算');
 const reciprocal=FOV.solveWorkPlanes({...s,projector:projection}).planes;
 for(const [i,plane] of planes.entries())near(reciprocal[i].result.projector.metrics.width,plane.result.projector.metrics.width,1e-9,plane.label+'切换倍率定义时画幅不变');
 const legacy={...d,link:'tr',tr:2};
 delete legacy.model;
 delete legacy.f;
 near(FOV.solve({...s,projector:legacy}).projector.metrics.width,57.5,1e-9,'旧方案只给出投射比仍按 TR 投影');
 s.pixelMode='tilted';
 d.yaw=-30;
 s.mountZ=5;
 const tilt=FOV.solve(s),height=120,angle=-Math.PI/6;
 // At the left and right DMD boundaries the outgoing ray angles differ
 // from the axis by atan(x/f). Intersect each ray with the horizontal plane.
 const xAt=col=>height*Math.tan(angle+Math.atan((col/d.nx-.5)*d.w/11.5));
 near(tilt.projector.metrics.width,xAt(d.nx)-xAt(0),1e-9,'光机倾斜与安装高度差共同决定投影宽度');
 const samples=FOV.pixelSampling(s,tilt).devices.find(item=>item.key==='projector').samples;
 near(samples[0].x,xAt(1)-xAt(0),1e-9,'倾斜光机左侧像素用两条边界光线求交');
 near(samples[2].x,xAt(d.nx)-xAt(d.nx-1),1e-9,'倾斜光机右侧像素用两条边界光线求交');
 const stereo={...clone(FOV.defaults.setups.stereo),scene:'stereo'};
 Object.assign(stereo.projector,{model:'magnification',mag:.2,magWD:115});
 near(FOV.solve(stereo).projector.metrics.width,38,1e-9,'双目中置光机按独立参考倍率求解');
 for(const [key,value] of [['mag',0],['mag',-1],['magWD',0],['magWD',NaN],['magConvention','unknown'],['model','unknown']]){
  throws(()=>FOV.solve({...s,projector:{...d,[key]:value}}),'拒绝光机无效参数 '+key+'='+value);
 }
}

console.log('== 投射比与倍率双向联动 ==');
{
 const s=clone(FOV.defaults),d=s.projector;
 Object.assign(d,{w:6.912,h:3.888,yaw:-28,magWD:300,mag:.0226});
 s.camera.wd=265;s.baseline=160;
 const link=FOV.syncProjectorCalibration;
 link(d,'mag');
 const H=d.h/.0226,W=H*(d.w/d.h);
 near(d.tr,300/W,1e-12,'由 DMD 短边和画幅比例求投射比');
 near(d.f,6.78,1e-12,'倍率 0.0226 对应等效焦距');
 near(d.tr,.9809027777777778,1e-12,'300 mm 参考 WD 的投射比');
 near(FOV.frameAnnotations(FOV.solve(s).projector).middle.value,172.11055672949,1e-9,'实际 265 mm 垂距、28° 时的光轴截长');
 const initial=FOV.solve(s).projector;
 d.mag=1;d.f=88;link(d,'tr');
 near(d.mag,.0226,1e-12,'由 TR 反算参考倍率');
 const recalculated=FOV.solve(s).projector;
 for(let i=0;i<4;i++)near(FOV.distance(initial.points[i],recalculated.points[i]),0,1e-9,'TR 反算后斜投画幅角点 '+i+' 不变');
 d.tr=1.25;link(d,'tr');
 near(d.mag,.0288,1e-12,'改 TR 后更新倍率');
 d.magWD=400;link(d,'magWD');
 near(d.mag,.0216,1e-12,'固定 TR 时倍率按参考 WD 反比变化');
 near(d.tr,1.25,1e-12,'固定 TR 时改变参考 WD 不改变投射比');
 d.mag=.0226;link(d,'mag');d.magWD=300;link(d,'magWD');
 near(d.mag,.0226,1e-12,'固定倍率时改变参考 WD 不改变倍率');
 near(d.tr,300/W,1e-12,'固定倍率时改变参考 WD 重新计算 TR');
 d.f=7.2;link(d,'f');
 near(d.mag,.024,1e-12,'等效焦距与倍率联动');
 d.w=7.2;link(d,'w');
 near(d.f,7.2,1e-12,'更换 DMD 宽保留等效焦距');
 near(d.tr,1,1e-12,'更换 DMD 宽更新投射比');
 d.h=4.4;link(d,'h');
 near(d.tr,1,1e-12,'仅更改 DMD 高不改变投射比');
 const old={...d,mag:0,magWD:0,link:'tr',tr:1.5,f:88};
 link(old,'',300);
 near(old.mag,.036,1e-12,'旧 TR 方案以名义轴距初始化倍率');
 near(old.f,10.8,1e-12,'旧 TR 方案不沿用隐藏焦距');
 const cal={...old,model:'magnification',mag:.0226,magWD:300,f:9,tr:5};
 link(cal);
 near(cal.tr,6.78/7.2,1e-12,'旧倍率方案不沿用隐藏 TR');
 const saved=JSON.stringify(cal);link(cal);
 ok(saved===JSON.stringify(cal),'重复载入不使倍率和投射比漂移');
 for(const key of ['mag','tr','f','magWD','w'])throws(()=>link({...d,[key]:0},key),'联动中拒绝零值 '+key);
}

console.log('== 线激光 ==');
{
 // 独立参考：相机光心 (B,0,H)，光线与 X=0 激光平面求交
 const ref=(B,H,sn,cs,f,x,y)=>{const r0=-sn-cs*y/f,t=-B/r0;return [t*x/f,H+t*(-cs+sn*y/f)];};
 const s=clone(G.defaults),rad=x=>x*Math.PI/180;
 s.projection.sensorTiltOverride=0;
 const r=G.solve(s);
 const sn=Math.sin(rad(s.theta)),cs=Math.cos(rad(s.theta)),U=s.camera.wd,B=U*sn,H=U*cs,f=s.camera.f;
 near(r.baseline,B,1e-9,'基线 B=(WD+后移)·sinθ');
 near(r.normalHeight,H,1e-9,'光心垂直高度 H');
 near(r.front[2],s.camera.wd*cs,1e-9,'镜头前端高度=WD·cosθ');
 const axis=ref(B,H,sn,cs,f,0,0);
 near(axis[0],0,1e-9,'光轴交点 Y=0');
 near(axis[1],0,1e-9,'光轴交点 Z=0（零高）');
 const top=s.camera.h/2,bot=-s.camera.h/2,x0=-s.camera.w/2,x1=s.camera.w/2;
 near(r.zTop,ref(B,H,sn,cs,f,x1,top)[1],1e-7,'上底 Z 独立光线求交');
 near(r.zBottom,ref(B,H,sn,cs,f,x0,bot)[1],1e-7,'下底 Z 独立光线求交');
 near(r.upperBase,ref(B,H,sn,cs,f,x1,top)[0]-ref(B,H,sn,cs,f,x0,top)[0],1e-7,'上底实长');
 near(r.lowerBase,ref(B,H,sn,cs,f,x1,bot)[0]-ref(B,H,sn,cs,f,x0,bot)[0],1e-7,'下底实长');
 near(r.height,r.zTop-r.zBottom,1e-12,'总高=上高下高之和');
 near(r.axisWidth,ref(B,H,sn,cs,f,x1,0)[0]-ref(B,H,sn,cs,f,x0,0)[0],1e-7,'光轴处横向视野');
 const p=s.camera.h/s.roi.ny,mid=r.sampling.samples[1];
 near(mid.sensorEdges[0],p/2,1e-12,'光轴取样上点=+p/2');
 near(mid.sensorEdges[1],-p/2,1e-12,'光轴取样下点=-p/2');
 near(mid.heightPitch,Math.abs(ref(B,H,sn,cs,f,0,p/2)[1]-ref(B,H,sn,cs,f,0,-p/2)[1]),1e-7,'光轴处测高间距独立对照');
 near(G.distanceFromBaseline(s,G.baseline(s)),s.camera.wd,1e-9,'基线→WD 往返一致');
 const mg=clone(s);mg.camera.model='magnification';mg.camera.mag=.04;mg.camera.magWD=400;mg.camera.originOffset=25;
 const rm=G.solve(mg);
 near(rm.optical.effectiveF,16,1e-12,'已知倍率等效焦距=倍率×参考WD');
 near(rm.upperBase,r.upperBase,1e-9,'倍率模型与针孔同有效焦距结果一致');
 near(rm.height,r.height,1e-9,'倍率模型总高一致（忽略后移量）');
 const th=clone(s);th.camera.model='thin';
 const rt=G.solve(th);
 near(rt.optical.effectiveF,16/384*400,1e-9,'薄透镜有效焦距=f·u/(u-f)');
 const lg=clone(s);lg.heightAxis='long';
 const rl=G.solve(lg);
 ok(rl.sensor.heightSensorAxis==='X'&&rl.sensor.lineSensorAxis==='Y','长边测高切换 Sensor 轴');
 ok(rl.sensor.nHeight===s.roi.nx,'长边测高使用 nx');
 const crop=clone(s);crop.roi.rh=100;
 const rc=G.solve(crop);
 ok(rc.roi.ry===Math.floor((s.roi.ny-100)/2),'ROI 测高方向自动居中');
 ok(rc.sampling.samples[1].withinROI,'光轴取样在 ROI 内');
 throws(()=>{const q=clone(s);q.roi.rw=q.roi.nx+1;G.solve(q);},'ROI 超出 Sensor 报错');
 throws(()=>{const q=clone(s);q.roi.nx=2560.5;G.solve(q);},'非整数像素数报错');
 throws(()=>{const q=clone(s);q.theta=1;G.solve(q);},'倾角过小无有限视野报错');
 ok(G.solve(s).laserReachesTop===true,'默认前端同高可覆盖上缘');
 const wide=clone(s);wide.theta=80;
 ok(G.solve(wide).laserReachesTop===false,'大倾角视野上缘超出前端高度时提示');
 near(G.solve(wide).unreachableHeight,9.954711859306883,1e-8,'80° 示例保留完整几何高度并量出未照射高度');
 near(G.solve(s).unreachableHeight,0,1e-8,'默认激光前端可照到几何上底');
 ok(r.sampling.samples.every(sample=>sample.illumination==='within'),'默认线激光三个取样像素均可照射');
 const partial=clone(s);partial.theta=78.56;
 ok(G.solve(partial).sampling.samples[0].illumination==='partial','激光前端穿过首枚像素时标记部分可照射');
 const outside=clone(s);outside.camera.f=4;outside.theta=55;
 const upperSample=G.solve(outside).sampling.samples[0];
 ok(upperSample.illumination==='outside','首枚像素整体位于激光前端上方时标记超出范围');
 near(upperSample.heightPitch,.238714,1e-6,'超出照射范围时保留几何间距');
 const singleRow=clone(s);singleRow.roi.rh=1;
 ok(!G.solve(singleRow).sampling.samples[1].withinROI,'居中单行开窗跨过光轴对称取样边界时标记参考值');
 throws(()=>G.load({version:10,product:'structuredLight'}),'拒绝面阵方案载入线激光');
 throws(()=>G.load({version:9,product:'lineLaser'}),'拒绝旧版本线激光方案');
 const saved=G.solve(s)&&G.load(JSON.parse(JSON.stringify(s)));
 near(saved.baseline,r.baseline,1e-9,'方案保存/载入基线一致');
 const conflictingPitch=clone(s);conflictingPitch.camera.pixelPitch/=2;
 throws(()=>G.load(conflictingPitch),'线激光载入拒绝像元与 Sensor X 尺寸矛盾');
 const conflictingHeight=clone(s);conflictingHeight.camera.h+=1;
 throws(()=>G.load(conflictingHeight),'线激光载入拒绝 Sensor Y 尺寸矛盾');
 const partialSensor=clone(s);delete partialSensor.camera.pixelPitch;delete partialSensor.camera.h;
 const inferredSensor=G.load(partialSensor).camera;
 near(inferredSensor.pixelPitch,s.camera.pixelPitch,1e-9,'缺省像元按现有 X 尺寸和像素数还原');
 near(inferredSensor.h,s.camera.h,1e-9,'缺省 Sensor Y 尺寸按同一像元还原');
 const oldScheme=clone(s);
 oldScheme.baseline=9876;oldScheme.camera.wd=400;oldScheme.theta=30;oldScheme.camera.originOffset=10;
 const loaded=G.load(oldScheme);
 near(loaded.baseline,205,1e-9,'旧方案按 WD、倾角和后移重算光心基线');
 near(loaded.camera.wd,400,1e-9,'旧基线不改变输入的镜头前端 WD');
 near(G.mountDimensions(mg).baseline,200,1e-9,'参考倍率模式的基线忽略旧后移量');
 ok(Number.isNaN(G.mountDimensions({...s,theta:0}).baseline),'无效倾角不显示基线');
}

console.log('== 居中 Sensor 沙姆视野估算 ==');
{
 const s=clone(G.defaults);
 const defaultResult=G.solve(s);
 ok(defaultResult.projection.mode==='scheimpflug'&&s.projection.sensorTiltOverride===null,'默认自动估算像面倾角');
 near(defaultResult.projection.tiltDegrees,-3.9632349674497855,1e-10,'自动像面倾角使用 Sensor 符号');
 ok(defaultResult.centerHit===defaultResult.axisHit&&defaultResult.centerHit[2]===0,'光轴交点和 Sensor 中心为同一个零点');
 ok(defaultResult.centerLeft===defaultResult.axisLeft&&defaultResult.centerRight===defaultResult.axisRight,'保留轴上宽度接口');
 ok(defaultResult.sampling.samples[1].label==='Sensor 中心','中心取样表使用 Sensor 中心标签');

 s.theta=42;
 Object.assign(s.camera,{model:'magnification',wd:55,magWD:55,mag:.9,pixelPitch:6.5,w:13.312,h:5.226});
 Object.assign(s.roi,{nx:2048,ny:804,rw:2048,rh:804});
 const estimated=G.solve(s);
 near(estimated.projection.tiltDegrees,-44.987141757,1e-9,'42° 安装时自动估算 Sensor 倾角');
 near(estimated.upperHeight,2.844685984,1e-9,'WD55、42°、0.9 倍用于简化估算的上高');
 near(estimated.lowerHeight,3.331244670,1e-9,'WD55、42°、0.9 倍用于简化估算的下高');
 near(estimated.frontNormalDistance,55*Math.cos(42*Math.PI/180),1e-12,'机械工作距离和垂直高度保持定义');
 const frontal=clone(s);frontal.theta=90;
 const symmetric=G.solve(frontal);
 ok(symmetric.rectangle&&symmetric.projection.tiltDegrees===0,'正视自动返回矩形及 0° 像面');
 near(symmetric.upperHeight,5.226/(2*.9),1e-12,'正视上高按参考倍率计算');
 near(symmetric.lowerHeight,symmetric.upperHeight,1e-12,'正视时上下高相等');

 const manual=clone(s);manual.projection.sensorTiltOverride=0;
 const untilted=G.solve(manual);
 ok(untilted.projection.tiltMode==='manual'&&untilted.projection.tiltDegrees===0,'输入的 0° 是有效手动值');
 near(untilted.upperHeight,4.098671279,1e-9,'固定 0° 时保留倾斜物面求交');
 near(untilted.lowerHeight,4.609185758,1e-9,'固定 0° 时计算下高');
 manual.theta=90;
 near(G.solve(manual).lowerHeight,symmetric.lowerHeight,1e-12,'正视时手动 0° 与自动结果一致');
 manual.projection.sensorTiltOverride=15;
 const sloped=G.solve(manual);
 near(sloped.projection.tiltDegrees,15,1e-12,'保留非零手动 Sensor 倾角');
 ok(sloped.upperHeight>sloped.lowerHeight,'手动正倾角按实际符号改变上下高');
 const roundtrip=G.load(JSON.parse(JSON.stringify(manual)));
 near(roundtrip.projection.sensorTiltOverride,15,1e-12,'保存和恢复时保留手动角度');
 manual.projection.sensorTiltOverride=null;
 near(G.solve(manual).upperHeight,symmetric.upperHeight,1e-12,'留空后恢复自动像面倾角');

 const crop=clone(s);crop.roi.rh=100;
 const cropped=G.solve(crop);
 ok(cropped.upperHeight<estimated.upperHeight&&cropped.lowerHeight<estimated.lowerHeight,'缩小 ROI 时重新估算上下高');
 near(cropped.centerWidth,estimated.centerWidth,1e-12,'测高裁切保留沿线中心宽度');
 ok(cropped.centerHit[2]===0&&cropped.sampling.samples[1].withinROI,'裁切仍以 Sensor 中心为零且中心可取样');
 near(cropped.sampling.samples[1].heightPitch,estimated.sampling.samples[1].heightPitch,1e-12,'中心像素间距与测高裁切无关');

 const old=clone(s);
 old.projection={mode:'calibrated',axisY:-.60954833,upper:2.27,lower:4.03,
  pupil:{enabled:true,tiltMode:'linked',sensorTilt:-45.006228,entranceOffset:48.695068}};
 const imported=G.load(old);
 ok(Object.keys(imported.projection).join()=== 'sensorTiltOverride','旧方案只载入单一角度字段');
 near(imported.camera.wd,old.camera.wd,1e-12,'旧方案保留镜头工作距离');
 near(imported.camera.mag,old.camera.mag,1e-12,'旧方案保留参考倍率');
 near(imported.roi.rh,old.roi.rh,1e-12,'旧方案保留测高 ROI');
 near(G.solve(imported).upperHeight,estimated.upperHeight,1e-12,'旧光瞳和零点标定不参与简化估算');
 old.projection.pupil.tiltMode='manual';
 old.projection.pupil.manualTilt=-12.5;
 near(G.load(old).projection.sensorTiltOverride,-12.5,1e-12,'旧方案已启用的手动倾角迁移到单个字段');
 old.projection.sensorTiltOverride=null;
 ok(G.load(old).projection.sensorTiltOverride===null,'新格式明确留空时优先采用自动');
 delete old.projection.sensorTiltOverride;
 old.projection.pupil.enabled=false;
 ok(G.load(old).projection.sensorTiltOverride===null,'未启用的旧手动角不会自动套入');

 const grazing=clone(G.defaults);
 delete grazing.projection;
 grazing.theta=11.6;
 const loadedGrazing=G.load(grazing);
 near(loadedGrazing.theta,11.6,1e-12,'旧方案载入保留近掠射角度供用户调整');
 throws(()=>G.solve(loadedGrazing),'视野几何无法与激光平面正常相交时提示');
}

console.log('== 相机景深 ==');
{
 const values=FOV.depthOfField(23,8,5,115);
 near(values[0].total,2.000151240169389,1e-10,'标准几何与原脚本一致');
 near(values[1].total,1.597299252471666,1e-10,'超焦距近似与原脚本一致');
 near(values[2].total,1.600077432858755,1e-10,'有限共轭与原脚本一致');
 const h=values[1].hyperfocal;
 const justBefore=FOV.depthOfField(23,8,5,h-1);
 ok(justBefore[0].far===Infinity&&Number.isFinite(justBefore[1].far)&&Number.isFinite(justBefore[2].far),'三式保留各自的无穷远阈值');
 ok(FOV.depthOfField(23,8,5,h).every(row=>row.far===Infinity&&row.total===Infinity),'达到超焦距时远端和总景深显示无穷远');
 throws(()=>FOV.depthOfField(23,0,5,115),'拒绝零光圈 F 值');
 throws(()=>FOV.depthOfField(23,8,5,23),'拒绝轴向物距等于焦距');
}


console.log('== 纵向倾斜画幅 ==');
{
 const s=clone(FOV.defaults);
 s.camera.pitch=25;
 s.pixelMode='tilted';
 const r=FOV.solve(s),q=FOV.frameDimensions(r.active);
 ok(q.horizontalBases&&q.kind==='梯形','上下底平行的画幅使用横向底边');
 near(q.high,r.active.metrics.height,1e-8,'梯形高等于平行上下底的垂直距离');
 near(q.upper,60.15,.01,'上底按实际边长');
 near(q.lower,53.25,.01,'下底按实际边长');
 const samples=FOV.pixelSampling(s,r).devices[0].samples;
 const [top,bottom]=samples.filter(p=>p.rowSample);
 near(top.y,.03450,.00001,'顶行按两条像素边缘求物方间距');
 near(bottom.y,.02705,.00001,'底行按两条像素边缘求物方间距');
 ok(top.row===1&&bottom.row===s.roi.ny,'纵向取样标记实际行号');
 s.roi.rh=600;s.roi.ry=300;
 const crop=FOV.pixelSampling(s).devices[0].samples.filter(p=>p.rowSample);
 ok(crop[0].row===301&&crop[1].row===900,'裁切后使用 ROI 的首行和末行');
 s.camera.yaw=10;
 ok(FOV.frameDimensions(FOV.solve(s).active).kind==='四边形','复合倾斜画幅按实际四边形计量');
}
console.log('== 视野图尺寸标注 ==');
{
 const s=clone(FOV.defaults),r=FOV.solve(s);
 const camera=FOV.frameAnnotations(r.active),proj=FOV.frameAnnotations(r.projector);
 const names=items=>items.map(x=>x.name).join('/');
 ok(camera.kind==='矩形'&&names(camera.edges)==='下边/右边/上边/左边'&&!camera.middle&&!camera.heights.length,'矩形只计四条边');
 near(camera.edges[0].value,r.active.metrics.width,1e-9,'相机实际宽度');
 near(camera.edges[1].value,r.active.metrics.height,1e-9,'相机实际高度');
 ok(names(proj.edges)==='下边/右底/上边/左底'&&names(proj.heights)==='左高/右高/总高','横向倾斜对应左右底');
 near(proj.heights[0].value,r.projector.axisHit[0]-r.projector.points[0][0],1e-9,'左高取实际光轴位置');
 near(proj.heights[1].value,r.projector.points[1][0]-r.projector.axisHit[0],1e-9,'右高取实际光轴位置');
 near(proj.heights[2].value,r.projector.metrics.width,1e-9,'光机总高为两底间距');
 near(proj.middle.value,FOV.frameDimensions(r.projector).middle,1e-9,'光轴截长与光机视野读数一致');
 const annotate=(points,axisHit)=>FOV.frameAnnotations({points,axisHit,metrics:FOV.metrics(points)});
 const p=[[-5,-3],[7,-3],[4,5],[-2,5]],axis=[1,2],q=annotate(p,axis);
 ok(q.horizontalBases&&names(q.edges)==='下底/右边/上底/左边'&&names(q.heights)==='上高/下高/总高','纵向倾斜对应上下底');
 near(q.edges[1].value,Math.sqrt(73),1e-9,'梯形斜边按两端实距');
 near(q.middle.value,8.25,1e-9,'光轴截长按实际截线，不取平均宽');
 near(q.heights[0].value,3,1e-9,'上高至光轴');
 near(q.heights[1].value,5,1e-9,'光轴至下底');
 near(q.heights[2].value,8,1e-9,'总高按底边法向');
 ok(q.heights.every(h=>h.segment.every(a=>Math.abs(a[0]-axis[0])<1e-9)),'三条高度尺寸线沿光轴处对齐');
 const rotate=([x,y])=>[.8*x-.6*y,.6*x+.8*y],rot=annotate(p.map(rotate),rotate(axis));
 near(rot.middle.value,8.25,1e-9,'旋转后截线仍与底边平行');
 near(rot.heights[0].value,3,1e-9,'旋转后分高仍垂直于底边');
 for(const a of [[20,1],[1,7]]){
  const outside=annotate(p,a);
  ok(!outside.middle&&names(outside.heights)==='总高','光轴在画幅外只保留总高 '+a);
 }
 Object.assign(s.camera,{pitch:25,yaw:10});
 const quad=FOV.frameAnnotations(FOV.solve(s).active);
 ok(quad.kind==='四边形'&&quad.middle.value>0&&quad.heights.length===0,'复合倾斜保留真实截线，不给出梯形高度');
}
console.log('== 对焦处衍射斑 ==');
{
 const spot=FOV.diffractionSpot(8,550,5);
 near(spot.diameterUm,10.736,1e-12,'输入 F8 的艾里斑第一暗环直径，μm');
 near(spot.pixels,2.1472,1e-12,'艾里斑直径跨越的像元数');
 near(FOV.diffractionSpot(4,550,5).diameterUm,spot.diameterUm/2,1e-12,'衍射斑直径正比于输入 F 值');
 near(FOV.diffractionSpot(8,550,2.5).pixels,spot.pixels*2,1e-12,'像元尺寸只改变跨越像元数');
 throws(()=>FOV.diffractionSpot(0,550,5),'拒绝零光圈 F 值');
 throws(()=>FOV.diffractionSpot(8,0,5),'拒绝零波长');
 throws(()=>FOV.diffractionSpot(8,550,Infinity),'拒绝非有限像元尺寸');
}

console.log('\n结果：'+passed+' 通过，'+failed+' 失败');
process.exit(failed?1:0);
