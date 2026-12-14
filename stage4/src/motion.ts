import { Matrix4, Quaternion, Vector3, MathUtils } from 'three'

export type Side='left'|'right'
export const sides=['left','right'] as const
export const digits=['thumb','index','middle','ring','pinky'] as const
export type Point=[number,number,number]
export type Pose=Record<string,Vector3>
export type Frame={timestamp:number; frame_idx:number; joints_3d:Record<string,Point>;valid?:boolean;invalid_reason?:string|null}
export type Motion={attribution?:string;fps:number;duration:number;joint_names:string[];frames:Frame[]}
export type Clip={name:string;duration:number;fps:number;frames:Frame[];channels:number;hands:number;feet:number;face:number;source:'studio'|'file'|'capture';attribution?:string}
export const boneSide=(s:Side)=>s==='left'?'_L':'_R'
export const sign=(s:Side)=>s==='left'?1:-1
export const D=Math.PI/180
export const X=new Vector3(1,0,0),Y=new Vector3(0,1,0),Z=new Vector3(0,0,1)
export const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z)
export const delta=(a:Vector3,b:Vector3)=>a.clone().sub(b)
export const q=(v:Vector3,deg:number)=>new Quaternion().setFromAxisAngle(v,deg*D)
export const rot=(pitch:number,yaw:number,tilt:number)=>q(Y,yaw).multiply(q(X,pitch)).multiply(q(Z,tilt))
export const along=(origin:Vector3,v:Vector3,r:Quaternion)=>v.clone().applyQuaternion(r).add(origin)
export function finger(side:Side,n:number,j:number) {
  const sections=n===0?['cmc','mcp','ip','tip']:['mcp','pip','dip','tip']
  return side+'_'+digits[n]+'_'+sections[j]
}
export const core=['hips','spine','neck','head',...sides.flatMap(s=>['shoulder','elbow','wrist','hip','knee','ankle'].map(k=>s+'_'+k))]
export const channels=[...core,...sides.flatMap(s=>[s+'_foot',s+'_heel',s+'_big_toe',s+'_small_toe',
  ...digits.flatMap((_,i)=>[0,1,2,3].map(j=>finger(s,i,j)))]),'nose','left_ear','right_ear','left_eye','right_eye']
export function axes(x:Vector3,up:Vector3,fallback=new Quaternion()){
  const y=up.clone().normalize(),z=x.clone().cross(y)
  if(z.lengthSq()<1e-10||!Number.isFinite(z.lengthSq()))return fallback.clone()
  z.normalize()
  const right=y.clone().cross(z)
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right,y,z))
}
export function turn(a:Vector3,b:Vector3){
  if(Math.min(a.lengthSq(),b.lengthSq())<1e-10)return new Quaternion()
  return new Quaternion().setFromUnitVectors(a.clone().normalize(),b.clone().normalize())
}
export function frameAt(clip:Clip,t:number,out:Pose={}):Pose{
  const list=clip.frames
  let low=0,high=list.length-1
  while(low<high){const mid=(low+high)>>1;if(list[mid].timestamp<t)low=mid+1;else high=mid}
  const b=list[low],a=list[Math.max(0,low-1)]
  const current=t>=b.timestamp-1e-9?b:a
  if(current.valid===false){for(const key of Object.keys(out))delete out[key];return out}
  if(a.valid===false||b.valid===false){
    for(const k of channels){const p=current.joints_3d[k];if(p)(out[k]??=vec()).fromArray(p);else delete out[k]}
    return out
  }
  const f=b.timestamp===a.timestamp?1:MathUtils.clamp((t-a.timestamp)/(b.timestamp-a.timestamp),0,1)
  for(const k of channels){
    const p=a.joints_3d[k],r=b.joints_3d[k]
    if(!p||!r){
      const only=f===1?r:f===0?p:null
      if(only)(out[k]??=vec()).fromArray(only)
      else delete out[k]
      continue
    }
    ;(out[k]??=vec()).set(p[0]+(r[0]-p[0])*f,p[1]+(r[1]-p[1])*f,p[2]+(r[2]-p[2])*f)
  }
  return out
}
export function readClip(input:unknown,name:string):Clip{
  const data=input as Partial<Motion>
  if(!data||!Array.isArray(data.frames)||data.frames.length<2)throw Error('至少需要两帧动作，包含 timestamp 和 joints_3d。')
  const frames:Frame[]=[]
  const fps=Number(data.fps)
  let previous=-1
  const counts:Record<string,number>={}
  for(const [i,frame] of data.frames.entries()){
    const t=frame?.timestamp
    if(!Number.isFinite(t)||t<0||t<=previous)throw Error('第 '+(i+1)+' 帧时间须为递增的秒数。')
    previous=t
    if(frame.valid!==undefined&&typeof frame.valid!=='boolean')throw Error('第 '+(i+1)+' 帧 valid 应为布尔值。')
    if(frame.invalid_reason!=null&&typeof frame.invalid_reason!=='string')throw Error('invalid_reason 应为字符串。')
    if(frame.valid===false){
      if(!frame.joints_3d||typeof frame.joints_3d!=='object'||Array.isArray(frame.joints_3d)||Object.keys(frame.joints_3d).length)throw Error('无效帧须使用空关节表。')
      frames.push({frame_idx:frame.frame_idx??i,timestamp:t,joints_3d:{},valid:false,invalid_reason:frame.invalid_reason})
      continue
    }
    const joints_3d:Record<string,Point>={}
    for(const k of channels){
      const p=frame.joints_3d?.[k]
      if(p==null)continue
      if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))throw Error('第 '+(i+1)+' 帧的 '+k+' 坐标无效。')
      joints_3d[k]=p
      counts[k]=(counts[k]??0)+1
    }
    const absent=core.find(k=>!joints_3d[k])
    if(absent)throw Error('第 '+(i+1)+' 帧缺少 '+absent+'，请补齐 16 个核心身体点。')
    frames.push({frame_idx:frame.frame_idx??i,timestamp:t,joints_3d,valid:frame.valid})
  }
  const start=frames[0].timestamp
  for(const frame of frames)frame.timestamp-=start
  const duration=frames.at(-1)!.timestamp
  const full=channels.filter(k=>counts[k]===frames.length)
  return {frames,duration,name,attribution:typeof data.attribution==='string'?data.attribution:undefined,source:'file',fps:fps>0&&Number.isFinite(fps)?fps:(frames.length-1)/duration,
    channels:full.length,hands:full.filter(k=>/_(thumb|index|middle|ring|pinky)_/.test(k)).length,
    feet:full.filter(k=>/_(heel|big_toe|small_toe)$/.test(k)).length,
    face:full.filter(k=>/nose|_ear|_eye/.test(k)).length}
}
export function asMotion(clip:Clip):Motion {
  return {attribution:clip.attribution,fps:clip.fps,duration:clip.duration,joint_names:channels.filter(k=>clip.frames.some(f=>f.joints_3d[k])),frames:clip.frames}
}
