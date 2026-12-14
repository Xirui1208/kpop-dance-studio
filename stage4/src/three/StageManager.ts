import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {loadModel,copyModel,type Character} from '../rig'
import {placeCamera,shoulderYaw} from '../camera'
import {MannequinRig} from './MannequinRig'
import type {PreparedMotion} from '../utils/motionMath'
import type {CameraPreset,DanceStage3DProps} from '../types/motion'
import mannequinUrl from '../assets/UAL-Mannequin.glb?url'


export async function getWhiteModel(custom:string|undefined,signal:AbortSignal){
  const r=await fetch(custom??mannequinUrl,{signal})
  if(!r.ok)throw Error('白模资源加载失败（HTTP '+r.status+'）')
  return loadModel(await r.arrayBuffer())
}
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
function makeShadow(){
  const c=document.createElement('canvas');c.width=c.height=128
  const ctx=c.getContext('2d')!,g=ctx.createRadialGradient(64,64,1,64,64,64)
  g.addColorStop(0,'rgba(3,6,16,.93)');g.addColorStop(.48,'rgba(3,5,14,.47)');g.addColorStop(1,'rgba(0,0,0,0)')
  ctx.fillStyle=g;ctx.fillRect(0,0,128,128)
  return new T.CanvasTexture(c)
}
export type State={props:DanceStage3DProps;left?:PreparedMotion;right?:PreparedMotion}
export class StageManager{
  private readonly gpu:T.WebGLRenderer
  private readonly scene=new T.Scene()
  private readonly floor=new T.Group()
  private readonly lens=new T.PerspectiveCamera(16,1,.01,100)
  private readonly controls:OrbitControls
  private readonly key=new T.DirectionalLight(0xfff6eb,2.4)
  private readonly map=makeShadow()
  private readonly ref:MannequinRig
  private readonly user:MannequinRig
  private readonly observer:ResizeObserver
  private w=0
  private h=0
  private dirty=true
  private last?:State
  private oldErrors=''
  private oldTime=-1
  private oldRef=-1
  private lastPaint=0
  private mode?:CameraPreset
  private switchTime=-1
  private yaw=0
  private tilt=0
  private fromYaw=0
  private fromTilt=0
  private readonly a=v()
  private readonly b=v()
  private readonly aim=v()
  private readonly delta=v()
  private readonly home=v()
  private readonly front=v()
  private readonly groundMaterial=new T.ShadowMaterial({color:0x020514,opacity:.46,depthWrite:false})
  private disposed=false
  constructor(private host:HTMLElement,mesh:Character,private warn:(msg:string)=>void){
    const renderer=this.gpu=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'})
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6))
    renderer.setClearColor(0,0)
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap
    renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.89
    Object.assign(renderer.domElement.style,{display:'block',width:'100%',height:'100%'})
    const other=copyModel(mesh)
    for(const m of new Set((mesh?.parts??[]).flatMap(p=>[p.material].flat())))m.dispose()
    this.ref=new MannequinRig(mesh,true,this.map,this.invalidate)
    this.user=new MannequinRig(other,false,this.map,this.invalidate)
    this.scene.add(this.ref.group,this.user.group)
    const sky=new T.HemisphereLight(0xeef4ff,0x8b9dbb,1.22)
    const rim=new T.DirectionalLight(0xcce4ff,2.15)
    rim.position.set(1,2,-4)
    const fill=new T.DirectionalLight(0xbcd9ff,1.05)
    fill.position.set(4,1,2)
    this.key.position.set(-2.1,4.9,3.7);this.key.castShadow=true
    this.key.shadow.mapSize.set(1024,1024)
    Object.assign(this.key.shadow.camera,{left:-3,right:3,bottom:-2,top:3,near:.3,far:12})
    this.key.shadow.camera.updateProjectionMatrix();this.key.shadow.normalBias=.006;this.key.shadow.bias=-.0002
    this.scene.add(this.key,sky,rim,fill)
    const floor=new T.Mesh(new T.PlaneGeometry(40,40),this.groundMaterial)
    floor.rotation.x=-Math.PI/2;floor.receiveShadow=true
    this.scene.add(floor,this.floor)
    const grid=new T.GridHelper(12,30,0x66819c,0x74859f)
    grid.material.transparent=true;grid.material.opacity=.19;grid.material.depthWrite=false
    grid.position.y=-.002;this.floor.add(grid)
    for(const r of [.77,.791]){
      const ring=new T.Mesh(new T.RingGeometry(r,r+.004,120),new T.MeshBasicMaterial({color:0xb3d3ff,transparent:true,opacity:.5,depthWrite:false}))
      ring.rotation.x=-Math.PI/2;ring.position.y=.001;this.floor.add(ring)
    }
    host.appendChild(renderer.domElement)
    this.controls=new OrbitControls(this.lens,renderer.domElement)
    this.controls.enablePan=true;this.controls.enableDamping=true;this.controls.enabled=false
    this.controls.minDistance=.2;this.controls.maxDistance=28;this.controls.maxPolarAngle=Math.PI*.515
    this.controls.addEventListener('change',this.invalidate)
    renderer.domElement.addEventListener('webglcontextrestored',this.invalidate)
    this.observer=new ResizeObserver(this.resize);this.observer.observe(host);this.resize()
  }
  private invalidate=()=>{this.dirty=true}
  private resize=()=>{
    this.w=this.host.clientWidth;this.h=this.host.clientHeight
    if(this.w&&this.h)this.gpu.setSize(this.w,this.h,false)
    this.dirty=true
  }
  render(s:State,now:number){
    if(!this.w||!this.h||this.disposed)return
    const {left,right,props:p}=s
    if(!left&&!right)return
    const clock=p.getTime?.()??p
    const ut=Number.isFinite(clock.userTime)?clock.userTime:0
    const referenceTime=clock.refTime??p.refTime
    const rt=Number.isFinite(referenceTime)?referenceTime!:ut
    const issue=p.activeIssue
    const errors=clock.jointErrors??p.jointErrors
    const camera=p.cameraPreset??'front',free=camera==='free'
    if(this.controls.enabled)this.controls.update()
    const signal=errors?JSON.stringify(errors):''
    const changed=this.last!==s||ut!==this.oldTime||rt!==this.oldRef||signal!==this.oldErrors
    this.oldErrors=signal
    if(!changed&&!issue&&!this.dirty&&now-this.switchTime>410)return
    this.dirty=false
    const dt=Math.min(.25,Math.max(.001,(now-this.lastPaint)/1000));this.lastPaint=now
    const dual=!!left&&!!right,overlay=dual&&p.layoutMode==='overlay',split=dual&&!overlay
    const primary=left?this.ref:this.user,m=left??right!
    const norm=dual&&p.normalizeBodyScale!==false?left!.body:undefined
    const leftSize=left?.body.leg??0,rightSize=norm?.leg??right?.body.leg??0
    const size=Math.max(leftSize,rightSize)/.809
    this.ref.group.position.x=split?-.85:0;this.user.group.position.x=split?.85:0
    if(left)this.ref.update(left,rt,undefined,overlay,p,undefined,dt)
    if(right&&this.user.update(right,ut,norm,overlay,p,errors,dt))this.dirty=true
    const assetError=[left?this.ref.assetStatus:'idle',right?this.user.assetStatus:'idle'].some(st=>st==='failed'||st==='missing')
    const missing=[left&&!this.ref.available?'参考动作暂不可用':'',right&&!this.user.available?'练习动作暂不可用':''].filter(Boolean).join(' · ')
    this.warn(assetError?'外部动画缺失或无法读取，已切换到白模。':missing)
    const locked=p.follow!==false&&!free&&camera!=='top'&&primary.available
    const heading=locked?shoulderYaw(primary.world('left_shoulder',this.a),primary.world('right_shoulder',this.b),!!p.mirror):0
    const yaw=heading+(camera==='back'?Math.PI:camera==='left'?-Math.PI/2:camera==='right'?Math.PI/2:free?.46:0)
    const tilt=camera==='top'?Math.PI/2-.0001:free?.13:0
    const change=this.mode!==camera
    if(change){
      const wasFree=this.mode==='free'
      if(wasFree){
        this.front.subVectors(this.lens.position,this.controls.target).normalize()
        this.yaw=Math.atan2(this.front.x,this.front.z);this.tilt=Math.asin(this.front.y)
      }
      this.fromYaw=this.yaw;this.fromTilt=this.tilt
      this.switchTime=!this.mode||free?now-500:now
      this.mode=camera
    }
    let f=Math.min(1,Math.max(0,(now-this.switchTime)/400));f=f*f*(3-2*f)
    this.yaw=this.fromYaw+Math.atan2(Math.sin(yaw-this.fromYaw),Math.cos(yaw-this.fromYaw))*f
    this.tilt=this.fromTilt+(tilt-this.fromTilt)*f
    if(f===1)this.yaw=yaw
    this.controls.enabled=free
    this.gpu.domElement.style.touchAction=free?'none':'pan-y'
    this.gpu.domElement.style.cursor=free?'grab':'default'
    const wide=split?Math.floor(this.w/2):this.w
    const height=1.043*Math.max(left?.extent??0,(right?.extent??0)*(right&&norm?norm.leg/right.body.leg:1))
    const baseSpan=locked||overlay?1.94*size:Math.max(left?.width??0,right?.width??0,1.95*size)
    const draw=(rig:MannequinRig,data:PreparedMotion,x:number,w:number)=>{
      this.ref.group.visible=!!left&&this.ref.available&&(overlay||rig===this.ref)
      this.user.group.visible=!!right&&this.user.available&&(overlay||rig===this.user)
      const aspect=w/this.h,center=this.aim,focus=p.focus??'all'
      let extent=height,span=baseSpan
      center.copy(data.center)
      if(p.mirror)center.x*=-1
      center.x+=rig.group.position.x
      if(locked&&rig.available){
        center.copy(rig.world('left_shoulder',this.a)).lerp(rig.world('right_shoulder',this.b),.5)
      }
      if(overlay&&!locked)center.x=center.z=0
      center.y=height*.425
      this.floor.position.set(center.x,0,center.z);this.floor.rotation.y=heading
      if(focus==='chest'&&rig.available){
        rig.world('neck',center);center.y-=.08*size;extent=1.08*size;span=1.46*size
      }else if(focus==='feet'&&rig.available){
        center.copy(rig.world('left_ankle',this.a)).lerp(rig.world('right_ankle',this.b),.5)
        center.y+=.16*size;extent=.82*size;span=1.16*size
      }else if(focus!=='all'&&rig.available){
        rig.focusHand(focus==='handsL',center);extent=.415*size;span=.43*size
      }
      if(free){
        if(change||s.left!==this.last?.left||s.right!==this.last?.right||focus!==this.last?.props.focus){
          this.home.copy(center)
          placeCamera(this.lens,center,this.yaw,aspect,Math.max(extent,span/aspect),this.tilt,30)
          this.controls.target.copy(center)
          this.controls.update()
        }else{
          this.lens.position.add(this.delta.subVectors(center,this.home))
          this.controls.target.add(this.delta);this.home.copy(center)
          this.lens.aspect=aspect;this.lens.updateProjectionMatrix()
        }
      }else placeCamera(this.lens,center,this.yaw,aspect,Math.max(extent,span/aspect),this.tilt)
      this.user.effects.pulse(this.lens,now/1000)
      this.gpu.setViewport(x,0,w,this.h);this.gpu.setScissor(x,0,w,this.h)
      this.gpu.render(this.scene,this.lens)
    }
    this.gpu.setScissorTest(true)
    draw(primary,m,0,wide)
    if(split)draw(this.user,right!,wide,this.w-wide)
    this.gpu.setScissorTest(false)
    this.last=s;this.oldTime=ut;this.oldRef=rt
  }
  dispose(){
    if(this.disposed)return
    this.disposed=true;this.observer.disconnect()
    this.controls.removeEventListener('change',this.invalidate);this.controls.dispose()
    this.gpu.domElement.removeEventListener('webglcontextrestored',this.invalidate)
    this.ref.dispose();this.user.dispose();this.map.dispose();this.key.shadow.dispose()
    this.scene.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.LineSegments){o.geometry.dispose();for(const m of [o.material].flat())m.dispose()}})
    this.gpu.dispose();this.gpu.forceContextLoss();this.gpu.domElement.remove()
  }
}
