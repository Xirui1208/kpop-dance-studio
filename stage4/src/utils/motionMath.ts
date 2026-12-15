import {Vector3} from 'three'
import {asMotion,frameAt,readClip,core,channels,type Pose,type Clip,type Point} from '../motion'
import {BONE_SEGMENTS,type MotionData,type CoreJointName,type MotionFrame} from '../types/motion'

export const REQUIRED_JOINTS=Object.freeze([...core] as CoreJointName[])
export const SUPPORTED_JOINTS=Object.freeze([...channels])
export type BodyProportions={lengths:Partial<Record<CoreJointName,number>>,leg:number}
export interface PreparedMotion {clip:Clip;body:BodyProportions;url?:string;extent:number;width:number;center:Vector3}

// Strict form for module 1. Incoming frame IDs, mirror metadata, attribution
// and optional rotations are preserved. Playback timing follows timestamps.
export function parseMotion(input:unknown,name='动作'):MotionData{
  const source=input as MotionData
  if(!source||!Number.isFinite(source.fps)||source.fps<=0)throw Error(name+' 的 fps 必须是正数。')
  if(!Number.isFinite(source.duration)||source.duration<=0)throw Error(name+' 的 duration 必须是正数（秒）。')
  if(!Array.isArray(source.joint_names)||!source.joint_names.every(k=>typeof k==='string')||
    !core.every(k=>source.joint_names.includes(k)))throw Error(name+' 的 joint_names 缺少核心关节。')
  if(source.attribution!==undefined&&typeof source.attribution!=='string')throw Error('attribution 应为字符串。')
  if(source.is_mirrored!==undefined&&typeof source.is_mirrored!=='boolean')throw Error('is_mirrored 应为布尔值。')
  if(source.mesh_glb_url!==undefined&&typeof source.mesh_glb_url!=='string')throw Error('mesh_glb_url 应为字符串。')
  let clip:Clip
  try{clip=readClip(input,name)}catch(e){throw Error(name+' · '+(e as Error).message)}
  const result:MotionData=asMotion(clip)
  let prev=-1
  for(const [i,f] of source.frames.entries()){
    if(!Number.isSafeInteger(f.frame_idx)||f.frame_idx<=prev)throw Error(name+' 第 '+(i+1)+' 帧的 frame_idx 应为递增非负整数。')
    prev=f.frame_idx
    const frame:MotionFrame=result.frames[i]
    frame.frame_idx=prev
    if(f.joint_evidence!==undefined){
      if(!f.joint_evidence||typeof f.joint_evidence!=='object'||Array.isArray(f.joint_evidence)||
        Object.entries(f.joint_evidence).some(([k,v])=>!source.joint_names.includes(k)||!['supported_2d','inferred','derived','unknown'].includes(v)))
        throw Error('joint_evidence 中包含无效关节或证据类型。')
      frame.joint_evidence={...f.joint_evidence}
    }
    if(f.inferred_joints!==undefined){
      if(!Array.isArray(f.inferred_joints)||f.inferred_joints.some(k=>typeof k!=='string'||!source.joint_names.includes(k)||f.joint_evidence?.[k]!=='inferred'))
        throw Error('inferred_joints 必须对应模型推测的关节。')
      frame.inferred_joints=[...f.inferred_joints]
    }
    if(f.bone_quaternions!==undefined){
      if(!f.bone_quaternions||typeof f.bone_quaternions!=='object'||Array.isArray(f.bone_quaternions)||
        Object.values(f.bone_quaternions).some(q=>!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)))
        throw Error(name+' 第 '+(i+1)+' 帧的骨骼四元数无效。')
      frame.bone_quaternions=f.bone_quaternions
    }
  }
  if(source.is_mirrored!==undefined)result.is_mirrored=source.is_mirrored
  if(source.mesh_glb_url!==undefined)result.mesh_glb_url=source.mesh_glb_url
  if(source.schema_version!==undefined)result.schema_version=source.schema_version
  if(source.metadata!==undefined)result.metadata=source.metadata
  return result
}
export function validateMotion(input:unknown){
  try{return {ok:true as const,data:parseMotion(input)}}
  catch(e){return {ok:false as const,error:(e as Error).message}}
}
export async function loadMotion(source:string|Blob,signal?:AbortSignal){
  let text:string
  if(typeof source==='string'){
    const response=await fetch(source,{signal})
    if(!response.ok)throw Error('读取动作失败（HTTP '+response.status+'）')
    text=await response.text()
  }else text=await source.text()
  let value:unknown
  try{value=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw Error('需要有效的 UTF-8 动作 JSON。')}
  return parseMotion(value)
}
function median(a:number[]){
  a.sort((x,y)=>x-y)
  return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2
}
export function getBoneLengths(motion:MotionData):BodyProportions{
  const lengths:BodyProportions['lengths']={}
  for(const {child,parent} of BONE_SEGMENTS){
    const values:number[]=[]
    for(const frame of motion.frames.filter(f=>f.valid!==false).slice(0,30)){
      const a=frame.joints_3d[parent],b=frame.joints_3d[child]
      if(!a||!b)continue
      const d=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])
      if(d>.0001)values.push(d)
    }
    if(values.length)lengths[child]=median(values)
  }
  const leg=((lengths.left_knee??0)+(lengths.left_ankle??0)+(lengths.right_knee??0)+(lengths.right_ankle??0))/2
  return {lengths,leg:leg>.05?leg:.809}
}
export function prepareMotion(motion:MotionData,name='动作'):PreparedMotion{
  const data=parseMotion(motion,name)
  const clip=readClip(data,name),body=getBoneLengths(data)
  const min=new Vector3(Infinity,0,Infinity),max=new Vector3(-Infinity,0,-Infinity)
  const tmp=new Vector3()
  for(const f of clip.frames)for(const [k,p] of Object.entries(f.joints_3d)){
    tmp.fromArray(p as Point)
    if(k==='head')tmp.y+=.19
    if(k.endsWith('_wrist'))tmp.y+=.13
    min.min(tmp);max.max(tmp)
  }
  const h=Math.max(1.68*body.leg/.809,max.y)
  if(!Number.isFinite(min.x)){min.set(-.5,0,-.5);max.set(.5,h,.5)}
  const center=min.clone().lerp(max,.5);center.y=h*.505
  return {clip,body,url:data.mesh_glb_url,extent:h*1.18,width:Math.max(max.x-min.x,max.z-min.z)+.35,center}
}
export function retargetPose(raw:Pose,source:BodyProportions,target:BodyProportions|undefined,overlay:boolean,out:Pose):Pose{
  if(!raw.hips){for(const key of Object.keys(out))delete out[key];return out}
  const scale=target?target.leg/source.leg:1
  const root=(out.hips??=new Vector3()).copy(raw.hips)
  root.y*=scale
  if(overlay){root.x=0;root.z=0}
  for(const {parent,child} of BONE_SEGMENTS){
    if(!raw[child]||!out[parent]){delete out[child];continue}
    const dir=(out[child]??=new Vector3()).subVectors(raw[child],raw[parent])
    const n=target?.lengths[child]
    if(n&&dir.lengthSq()>1e-12)dir.setLength(n)
    dir.add(out[parent])
  }
  for(const key of channels){
    if(core.includes(key)||key.endsWith('_foot'))continue
    if(!raw[key]){delete out[key];continue}
    const side=key.startsWith('left_')?'left_':'right_'
    const base=/nose|_eye|_ear/.test(key)?'head':/heel|_toe/.test(key)?side+'ankle':side+'wrist'
    ;(out[key]??=new Vector3()).subVectors(raw[key],raw[base]).multiplyScalar(scale).add(out[base])
  }
  return out
}
export class PoseSampler{
  private raw:Pose={}
  readonly pose:Pose={}
  sample(m:PreparedMotion,t:number,reference?:BodyProportions,overlay=false){
    frameAt(m.clip,Math.max(0,Math.min(m.clip.duration,Number.isFinite(t)?t:0)),this.raw)
    return retargetPose(this.raw,m.body,reference,overlay,this.pose)
  }
}
export function sampleMotion(data:PreparedMotion,t:number){
  return new PoseSampler().sample(data,t)
}
