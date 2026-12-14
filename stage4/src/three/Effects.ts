import * as T from 'three'
import {BONE_SEGMENTS,CORE_JOINT_NAMES,type CoreJointName,type ActiveIssueFocus,type JointErrors} from '../types/motion'
import {PoseSampler,type BodyProportions,type PreparedMotion} from '../utils/motionMath'
import {type Pose} from '../motion'

export function jointHeat(v:number){
  if(!Number.isFinite(v)||v<.25)return 0xffffff
  return v<.55?0xf59e0b:0xef4444
}
export function heatMap(errors:JointErrors={}){
  const map:JointErrors={}
  for(const {parent,child} of BONE_SEGMENTS){
    const value=Math.max(errors[parent]??0,errors[child]??0)
    map[child]=Number.isFinite(value)?Math.max(0,Math.min(1,value)):0
  }
  map.hips=errors.hips??0
  return map
}
function part(name:string):CoreJointName{
  const side=name.endsWith('_l')?'left':'right'
  const region=(key:string)=>(side+'_'+key) as CoreJointName
  if(name.startsWith('upperarm'))return region('elbow')
  if(/^(lowerarm|hand|thumb|index|middle|pinky|ring)/.test(name))return region('wrist')
  if(name.startsWith('clavicle'))return region('shoulder')
  if(name.startsWith('thigh'))return region('knee')
  if(name.startsWith('calf'))return region('ankle')
  if(/^(foot|ball)/.test(name))return region('foot')
  if(/^(neck|Head)/.test(name))return 'head'
  if(name.startsWith('spine'))return name==='spine_03'?'neck':'spine'
  return 'hips'
}
// Group vertices once by their principal skin influence. Only dirty groups are recolored.
export class HeatLayer {
  private readonly groups=new Map<CoreJointName,number[]>()
  private readonly colors=new Map<CoreJointName,T.Color>()
  private readonly attr:T.BufferAttribute
  private readonly dst=new T.Color()
  private clean=true
  constructor(mesh:T.SkinnedMesh){
    const g=mesh.geometry,index=g.getAttribute('skinIndex')
    this.attr=new T.BufferAttribute(new Float32Array(index.count*3).fill(1),3)
    g.setAttribute('color',this.attr)
    const keys=mesh.skeleton.bones.map(b=>part(b.name))
    const weight=g.getAttribute('skinWeight')
    for(let i=0;i<index.count;i++){
      let major=0
      for(let j=1;j<4;j++)if(weight.getComponent(i,j)>weight.getComponent(i,major))major=j
      const key=keys[index.getComponent(i,major)]
      if(!this.groups.has(key)){this.groups.set(key,[]);this.colors.set(key,new T.Color(0xffffff))}
      this.groups.get(key)!.push(i)
    }
  }
  update(errors:JointErrors|undefined,dt:number){
    if(!errors&&this.clean)return false
    let dirty=false,more=false
    const map=heatMap(errors)
    for(const [key,ids] of this.groups){
      const color=this.colors.get(key)!,amount=map[key]??0
      this.dst.setHex(jointHeat(amount))
      if(amount>=.55)this.dst.multiplyScalar(1.38)
      if(color.equals(this.dst))continue
      color.lerp(this.dst,1-Math.exp(-dt*25))
      if(Math.abs(color.r-this.dst.r)+Math.abs(color.b-this.dst.b)+Math.abs(color.g-this.dst.g)<.005)color.copy(this.dst)
      else more=true
      for(const index of ids)this.attr.setXYZ(index,color.r,color.g,color.b)
      dirty=true
    }
    if(dirty)this.attr.needsUpdate=true
    this.clean=!errors&&!more
    return dirty
  }
}
const points=['left_wrist','right_wrist','left_ankle','right_ankle']
const COUNT=19
function trail(color:number){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(COUNT*3),3).setUsage(T.DynamicDrawUsage))
  const c=new T.Color(color),a=new Float32Array(COUNT*4)
  for(let i=0;i<COUNT;i++)a.set([c.r,c.g,c.b,i/(COUNT-1)],i*4)
  g.setAttribute('color',new T.BufferAttribute(a,4))
  const obj=new T.Line(g,new T.LineBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,depthTest:false,toneMapped:false}))
  obj.frustumCulled=false;obj.renderOrder=5
  return obj
}
export class Effects{
  readonly group=new T.Group()
  private readonly rings=new Map<CoreJointName,T.Mesh<T.RingGeometry,T.MeshBasicMaterial>>()
  private readonly paths:T.Line[]
  private readonly sampler=new PoseSampler()
  private readonly tmp=new T.Vector3()
  private readonly skeleton=new T.Group()
  private readonly segments:T.Mesh<T.CylinderGeometry,T.MeshBasicMaterial>[]=[]
  private readonly dots=new Map<CoreJointName,T.Mesh<T.SphereGeometry,T.MeshBasicMaterial>>()
  constructor(readonly reference:boolean){
    this.paths=points.map(()=>trail(reference?0x5be9ff:0xff955c))
    this.group.add(...this.paths,this.skeleton)
    for(const joint of CORE_JOINT_NAMES){
      const ring=new T.Mesh(new T.RingGeometry(.049,.055,48),new T.MeshBasicMaterial({color:0xff584d,transparent:true,depthTest:false,depthWrite:false,side:T.DoubleSide,toneMapped:false}))
      ring.renderOrder=7;this.rings.set(joint,ring);this.group.add(ring)
      const dot=new T.Mesh(new T.SphereGeometry(.025,12,8),new T.MeshBasicMaterial())
      this.dots.set(joint,dot);this.skeleton.add(dot)
    }
    for(const _ of BONE_SEGMENTS){
      const seg=new T.Mesh(new T.CylinderGeometry(.009,.011,1,10),new T.MeshBasicMaterial())
      this.segments.push(seg);this.skeleton.add(seg)
    }
  }
  draw(p:Pose,skeletal:boolean,tint:boolean,errors?:JointErrors,issue?:ActiveIssueFocus|null){
    this.skeleton.visible=skeletal
    for(const [key,dot] of this.dots){
      const ring=this.rings.get(key)!
      ring.visible=!!p[key]&&!this.reference&&!!issue?.affectedJoints.includes(key)
      if(ring.visible)ring.position.copy(p[key])
      if(!skeletal)continue
      dot.visible=!!p[key]
      if(dot.visible){
        dot.position.copy(p[key])
        dot.material.color.setHex(tint?0x43dbff:jointHeat(errors?.[key]??0))
      }
    }
    if(!skeletal)return
    BONE_SEGMENTS.forEach(({parent,child},i)=>{
      const seg=this.segments[i],u=p[parent],v=p[child]
      seg.visible=!!u&&!!v
      if(!seg.visible)return
      seg.position.copy(u).lerp(v,.5)
      this.tmp.subVectors(v,u);seg.scale.y=this.tmp.length()
      seg.quaternion.setFromUnitVectors(T.Object3D.DEFAULT_UP,this.tmp.normalize())
      seg.material.color.setHex(tint?0x42cee4:jointHeat(Math.max(errors?.[parent]??0,errors?.[child]??0)))
    })
  }
  pulse(camera:T.Camera,t:number){
    for(const ring of this.rings.values())if(ring.visible){
      ring.quaternion.copy(camera.quaternion)
      if(this.group.parent?.scale.x===-1){ring.quaternion.y*=-1;ring.quaternion.z*=-1}
      ring.scale.setScalar(1.2+.2*Math.sin(5*t));ring.material.opacity=.8+.18*Math.cos(5*t)
    }
  }
  traces(on:boolean,m:PreparedMotion,t:number,body:BodyProportions|undefined,overlay:boolean,anchors:Pose){
    for(const path of this.paths)path.visible=on
    if(!on)return
    for(let j=0;j<COUNT;j++){
      const p=this.sampler.sample(m,t-(COUNT-1-j)*.6/(COUNT-1),body,overlay)
      for(let i=0;i<4;i++){
        const pos=this.paths[i].geometry.attributes.position
        const v=p[points[i]],d=anchors[points[i]]
        if(!v||!d){this.paths[i].visible=false;continue}
        pos.setXYZ(j,v.x+d.x,v.y+d.y,v.z+d.z)
        if(j===COUNT-1)pos.needsUpdate=true
      }
    }
  }
  dispose(){
    this.group.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.Line){o.geometry.dispose();o.material.dispose()}})
    this.group.removeFromParent()
  }
}
