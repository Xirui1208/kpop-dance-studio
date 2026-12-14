import * as T from 'three'
import {SkinDriver,type Character} from '../rig'
import {type Pose} from '../motion'
import {PoseSampler,type BodyProportions,type PreparedMotion} from '../utils/motionMath'
import {type DanceStage3DProps,type JointErrors,type CoreJointName} from '../types/motion'
import {Effects,HeatLayer} from './Effects'
import {AnimatedAvatar} from './AnimatedAvatar'

const anchors:Partial<Record<CoreJointName,string>>={
  hips:'hips',spine:'spine_02',neck:'neck_01',head:'Head',
  left_shoulder:'upperarm_l',right_shoulder:'upperarm_r',
  left_elbow:'lowerarm_l',right_elbow:'lowerarm_r',
  left_wrist:'hand_l',right_wrist:'hand_r',
  left_hip:'thigh_l',right_hip:'thigh_r',
  left_knee:'calf_l',right_knee:'calf_r',left_ankle:'foot_l',right_ankle:'foot_r'
}
const keys=Object.keys(anchors) as CoreJointName[]
export class MannequinRig{
  available=false
  readonly group=new T.Group()
  readonly driver:SkinDriver
  readonly sampler=new PoseSampler()
  readonly effects:Effects
  private readonly heat?:HeatLayer
  private readonly avatar:AnimatedAvatar
  readonly points:Pose={}
  readonly offsets:Pose={}
  readonly material:T.MeshStandardMaterial
  readonly groundShadow:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>[]=[]
  private readonly tmp=new T.Vector3()
  private inverse=new T.Matrix4()
  constructor(mesh:Character,readonly reference:boolean,shadow:T.Texture,changed:()=>void){
    this.material=new T.MeshStandardMaterial({roughness:.73,metalness:0,vertexColors:true})
    for(const part of mesh?.parts??[]){
      part.material=this.material
      // Clean figure shading: retain floor shadows, avoid shadow-map acne on skin.
      part.receiveShadow=false
      if(part!==mesh!.body)part.geometry.setAttribute('color',new T.BufferAttribute(new Float32Array(part.geometry.attributes.position.count*3).fill(1),3))
    }
    this.driver=new SkinDriver(mesh)
    if(mesh)this.heat=new HeatLayer(mesh.body)
    this.effects=new Effects(reference)
    this.avatar=new AnimatedAvatar(reference?'reference':'user',changed)
    this.group.add(this.driver.model.root,this.effects.group,this.avatar.root)
    for(let i=0;i<2;i++){
      const plane=new T.Mesh(new T.PlaneGeometry(.30,.45),new T.MeshBasicMaterial({map:shadow,transparent:true,depthWrite:false}))
      plane.rotation.x=-Math.PI/2
      this.group.add(plane);this.groundShadow.push(plane)
    }
    for(const k of keys){this.points[k]=new T.Vector3();this.offsets[k]=new T.Vector3()}
  }
  get assetStatus(){return this.avatar.status}
  update(m:PreparedMotion,t:number,body:BodyProportions|undefined,overlay:boolean,
    props:DanceStage3DProps,errors:JointErrors|undefined,dt:number){
    const p=this.sampler.sample(m,t,body,overlay)
    this.available=!!p.hips
    if(!this.available){this.group.visible=false;return false}
    const size=T.MathUtils.clamp((body??m.body).leg/this.driver.leg,.4,2.6)
    this.group.scale.x=props.mirror?-1:1
    this.group.updateMatrixWorld(true)
    this.inverse.copy(this.group.matrixWorld).invert()
    const skel=props.renderStyle==='skeleton'
    const ghost=this.reference&&overlay
    const tint=ghost||(this.reference&&props.tintReference===true)
    this.avatar.setSource(props.renderStyle==='avatar-glb'?m.url??null:undefined)
    const external=this.avatar.status==='ready'
    if(external){
      this.avatar.setLayout(overlay?'overlay':'side-by-side')
      this.avatar.update(t,p,body?body.leg/m.body.leg:1)
    }
    this.driver.model.root.visible=!skel&&!external
    for(const part of this.driver.model.parts){
      part.castShadow=!ghost&&!skel
      part.renderOrder=ghost?2:0
    }
    const mat=this.material
    mat.color.setHex(tint?0x32d3ee:0xffffff)
    if(mat.transparent!==tint){mat.transparent=tint;mat.needsUpdate=true}
    mat.depthWrite=!ghost;mat.depthTest=!ghost
    mat.opacity=ghost?.42:tint?.88:1
    this.driver.drive(p,size)
    for(const k of keys){
      const v=this.points[k]
      if(skel||external)v.copy(p[k])
      else this.driver.location(anchors[k]!,v).applyMatrix4(this.inverse)
      this.offsets[k].subVectors(v,p[k])
    }
    for(const k of ['left_foot','right_foot']){
      if(p[k])(this.points[k]??=new T.Vector3()).copy(p[k])
      else delete this.points[k]
    }
    const info=this.reference?undefined:errors
    const issue=this.reference?undefined:props.activeIssue
    const dirty=this.heat?.update(info,dt)??false
    this.effects.draw(this.points,skel,tint,info,issue)
    this.effects.traces(!!props.showTrails,m,t,body,overlay,this.offsets)
    for(const [i,oval] of this.groundShadow.entries()){
      const a=this.points[i?'right_ankle':'left_ankle']
      oval.position.set(a.x,.003,a.z+.045*size)
      oval.material.opacity=ghost?0:T.MathUtils.clamp(1.08-(a.y-.073*size)*7,0,1)
    }
    return dirty
  }
  world(k:string,out:T.Vector3){
    out.copy(this.points[k]);out.x*=this.group.scale.x;return out.add(this.group.position)
  }
  focusHand(left:boolean,out:T.Vector3){
    const k=left?'_l':'_r'
    this.driver.location('hand'+k,out).lerp(this.driver.location('middle_01'+k,this.tmp),.83)
  }
  dispose(){
    this.avatar.dispose();this.effects.dispose()
    for(const oval of this.groundShadow){oval.geometry.dispose();oval.material.dispose()}
    this.driver.dispose();this.material.dispose();this.group.removeFromParent()
  }
}
