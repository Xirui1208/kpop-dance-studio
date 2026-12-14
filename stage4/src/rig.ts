import {Bone,Group,Quaternion,SkinnedMesh,Vector3,MathUtils, type Material} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {clone} from 'three/addons/utils/SkeletonUtils.js'
import {axes,turn,delta,X,Y,Z,vec,sides,sign,finger,digits,q,type Pose} from './motion'

/** The original GLB armature, body, eyes and eyebrows stay together.
 * Animation is a change of basis from the artist's T-pose to world-space landmarks.
 * No vertex positions, joint bind matrices, hierarchy or weights are rewritten. */
export type Character={root:Group;body:SkinnedMesh;parts:SkinnedMesh[];kind?:'ual'|'superhero'}
function inspect(root:Group):Character {
  const isUAL=!!root.getObjectByName('DEF-hips')||root.userData.modelKind==='ual'
  if(isUAL){
    const aliases:Record<string,string>={'DEF-hips':'pelvis','DEF-spine.001':'spine_01','DEF-spine.002':'spine_02','DEF-spine.003':'spine_03','DEF-neck':'neck_01','DEF-head':'Head'}
    for(const [suffix,end] of [['.L','_l'],['.R','_r']]){
      for(const [src,dst] of [['shoulder','clavicle'],['upper_arm','upperarm'],['forearm','lowerarm'],['hand','hand'],['thigh','thigh'],['shin','calf'],['foot','foot'],['toe','ball']])aliases['DEF-'+src+suffix]=dst+end
      for(const digit of digits)for(let i=1;i<=3;i++)aliases['DEF-'+(digit==='thumb'?'thumb':'f_'+digit)+'.0'+i+suffix]=digit+'_0'+i+end
    }
    for(const [name,value] of Object.entries(aliases))aliases[name.replaceAll('.','')]=value
    root.traverse(o=>{if(aliases[o.name])o.name=aliases[o.name]})
    root.userData.modelKind='ual'
  }
  const parts:SkinnedMesh[]=[]
  root.traverse(o=>{if(o instanceof SkinnedMesh){parts.push(o);o.frustumCulled=false}})
  const body=isUAL?[...parts].sort((a,b)=>b.geometry.attributes.position.count-a.geometry.attributes.position.count)[0]:parts.find(o=>o.name==='SuperHero_Male')
  if(!body||!root.getObjectByName('pelvis')||!root.getObjectByName('pinky_03_r'))throw Error('需要 Quaternius UAL 或 Universal Base Characters 的完整骨骼和蒙皮。')
  root.updateMatrixWorld(true)
  return {root,body,parts,kind:isUAL?'ual':'superhero'}
}
export async function loadModel(buffer:ArrayBuffer){return inspect((await new GLTFLoader().parseAsync(buffer,'')).scene)}
export function copyModel(source:Character){
  const other=inspect(clone(source.root) as Group)
  for(const part of other.parts)part.geometry=part.geometry.clone()
  return other
}
export function disposeModel(model:Character){
  const materials=new Set<Material>()
  for(const part of model.parts){
    part.geometry.dispose();part.skeleton.dispose()
    for(const m of [part.material].flat())materials.add(m)
  }
  for(const m of materials)m.dispose()
  model.root.removeFromParent()
}
const identity=new Quaternion()
const across=(p:Pose,k:string)=>delta(p['left_'+k],p['right_'+k])
function direction(parent:Quaternion,base:Vector3,target:Vector3){
  return turn(base.applyQuaternion(parent),target).multiply(parent)
}
function bounded(qt:Quaternion,limit:number){
  const a=identity.angleTo(qt)
  return a>limit?identity.clone().slerp(qt,limit/a):qt
}
function aimFoot(p:Pose,k:string,pelvis:Quaternion,s:number){
  const toe=p[k+'foot'],big=p[k+'big_toe'],small=p[k+'small_toe'],heel=p[k+'heel']
  if(heel&&big&&small){
    const rest=axes(vec(.063*s,.003,-.035),vec(-.023*s,.007,.213))
    return axes(delta(small,big),delta(big,heel),rest).multiply(rest.invert())
  }
  const yaw=axes(X.clone().applyQuaternion(pelvis),Y)
  return toe?direction(yaw,vec(s*.006,-.055,.156),delta(toe,p[k+'ankle'])):yaw
}
const digitName=(n:number,j:number,end:string)=>digits[n]+(j===4?'_04_leaf':'_0'+j)+end
export class SkinDriver{
  readonly bones:Record<string,Bone>={}
  readonly rest:Pose={}
  readonly leg:number
  private readonly order:Bone[]=[]
  private readonly neutral:Record<string,Quaternion>={}
  private readonly world:Record<string,Quaternion>={}
  private readonly delta:Record<string,Quaternion>={}
  private readonly hips:Vector3
  private readonly palmBase:Quaternion[]=[]
  private readonly tmp=new Vector3()
  constructor(readonly model:Character){
    const b=this.rest
    model.root.updateMatrixWorld(true)
    model.root.traverse(o=>{
      if(!(o instanceof Bone))return
      const k=o.name
      this.order.push(o);this.bones[k]=o
      b[k]=o.getWorldPosition(vec())
      this.neutral[k]=o.getWorldQuaternion(new Quaternion()).normalize()
      this.world[k]=new Quaternion()
    })
    this.hips=b.thigh_l.clone().lerp(b.thigh_r,.5)
    this.leg=b.thigh_l.distanceTo(b.calf_l)+b.calf_l.distanceTo(b.foot_l)
    // UAL fingers end at segment 03; synthesize only a direction reference,
    // leaving the actual armature, mesh and skin weights intact.
    for(const end of ['_l','_r'])for(const digit of digits){
      const leaf=digit+'_04_leaf'+end
      if(!b[leaf])b[leaf]=b[digit+'_03'+end].clone().multiplyScalar(2).sub(b[digit+'_02'+end])
    }
    for(const end of ['_l','_r'])
      this.palmBase.push(axes(delta(b['index_01'+end],b['pinky_01'+end]),delta(b['middle_01'+end],b['hand'+end])))
  }
  private put(k:string,value:Quaternion){(this.delta[k]??=new Quaternion()).copy(value)}
  drive(p:Pose,size=1){
    const b=this.rest
    const hipLine=across(p,'hip')
    const pelvis=axes(hipLine,hipLine.clone().cross(Y).cross(hipLine))
    const mid=direction(pelvis,Y.clone(),delta(p.spine,p.hips))
    const chest=axes(across(p,'shoulder'),delta(p.neck,p.spine),mid)
    const face=p.left_ear&&p.right_ear?across(p,'ear'):p.left_eye&&p.right_eye?across(p,'eye'):null
    let head=direction(chest,vec(0,.155,.015),delta(p.head,p.neck))
    if(face&&p.nose){
      const both=p.left_eye&&p.right_eye
      const z=delta(p.nose,both?p.left_eye.clone().lerp(p.right_eye,.5):p.head)
      const up=face.clone().cross(z).negate()
      if(up.lengthSq()>1e-9)head=axes(face,up,head).multiply(axes(X,vec(0,both?.039:.11,.033)).invert())
    }
    this.put('root',identity);this.put('pelvis',pelvis)
    this.put('spine_01',pelvis.clone().slerp(mid,.65))
    this.put('spine_02',mid.clone().slerp(chest,.44));this.put('spine_03',chest)
    this.put('neck_01',chest.clone().slerp(head,.56));this.put('Head',head)
    for(const side of sides){
      const left=side==='left',end=left?'_l':'_r',s=sign(side),k=side+'_'
      const shoulder=p[k+'shoulder'],elbow=p[k+'elbow'],wrist=p[k+'wrist']
      const upper='upperarm'+end,fore='lowerarm'+end,hand='hand'+end
      const arm=direction(chest,delta(b[fore],b[upper]),delta(elbow,shoulder))
      const lower=direction(arm,delta(b[hand],b[fore]),delta(wrist,elbow))
      const rise=MathUtils.clamp((elbow.y-shoulder.y+.085)/.34,0,1)
      this.put('clavicle'+end,chest.clone().multiply(q(Z,13*s*rise)))
      this.put(upper,arm)
      const index=p[finger(side,1,0)],pinky=p[finger(side,4,0)],middle=p[finger(side,2,0)]
      let palm=lower.clone()
      if(index&&middle&&pinky&&delta(index,pinky).lengthSq()>1e-7){
        const basis=this.palmBase[left?0:1]
        palm=axes(delta(index,pinky),delta(middle,wrist),lower.clone().multiply(basis)).multiply(basis.clone().invert())
      }
      this.put(fore,lower)
      this.put(hand,palm)
      for(let n=0;n<5;n++){
        let prev=palm
        for(let j=0;j<3;j++){
          const a=p[finger(side,n,j)],z=p[finger(side,n,j+1)]
          const key=digitName(n,j+1,end)
          if(a&&z){
            const axis=delta(b[digitName(n,j+2,end)],b[key]).applyQuaternion(prev)
            prev=bounded(turn(axis,delta(z,a)),1.88).multiply(prev)
          }
          this.put(key,prev)
        }
      }
      const hip=p[k+'hip'],knee=p[k+'knee'],ankle=p[k+'ankle']
      const thigh='thigh'+end,shin='calf'+end,foot='foot'+end
      this.put(thigh,direction(pelvis,delta(b[shin],b[thigh]),delta(knee,hip)))
      this.put(shin,direction(pelvis,delta(b[foot],b[shin]),delta(ankle,knee)))
      this.put(foot,aimFoot(p,k,pelvis,s))
    }
    const root=this.model.root
    root.scale.setScalar(size)
    root.position.copy(this.hips).sub(b.pelvis).applyQuaternion(pelvis).add(b.pelvis).multiplyScalar(-size).add(p.hips)
    for(const bone of this.order){
      const key=bone.name,parent=bone.parent?.name??''
      const rotation=this.delta[key]??this.delta[parent]??identity
      this.world[key].copy(rotation).multiply(this.neutral[key])
      bone.quaternion.copy(this.world[parent]??identity).invert().multiply(this.world[key]).normalize()
    }
    root.updateMatrixWorld(true)
  }
  location(key:string,out:Vector3){
    if(key==='hips')return out.setFromMatrixPosition(this.bones.thigh_l.matrixWorld).lerp(this.tmp.setFromMatrixPosition(this.bones.thigh_r.matrixWorld),.5)
    return out.setFromMatrixPosition(this.bones[key].matrixWorld)
  }
  dispose(){disposeModel(this.model)}
}
