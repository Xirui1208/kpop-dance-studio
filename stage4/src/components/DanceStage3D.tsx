import {disposeModel} from '../rig'
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {prepareMotion} from '../utils/motionMath'
import {getWhiteModel, StageManager,type State} from '../three/StageManager'
import type {DanceStage3DProps,MotionData} from '../types/motion'
export type {DanceStage3DProps} from '../types/motion'

function safePrepare(input:MotionData|null,name:string){
  try{return {value:input?prepareMotion(input,name):undefined}}
  catch(err){return {error:err as Error}}
}

/** Controlled module 4 viewport. No player, demo data, network API or global CSS. */
export function DanceStage3D(props:DanceStage3DProps){
  const left=useMemo(()=>safePrepare(props.refMotion,'参考动作'),[props.refMotion])
  const right=useMemo(()=>safePrepare(props.userMotion,'练习动作'),[props.userMotion])
  const host=useRef<HTMLDivElement>(null)
  const current=useRef<State>({props})
  const [status,setStatus]=useState('')
  const [warning,setWarning]=useState('')
  const hasMotion=!!(left.value||right.value)
  useLayoutEffect(()=>{current.current={props,left:left.value,right:right.value}})
  useEffect(()=>{
    for(const problem of [left.error,right.error])if(problem)current.current.props.onError?.(problem)
  },[left,right])
  useEffect(()=>{
    if(!hasMotion)return
    const abort=new AbortController()
    let stage:StageManager|undefined,raf=0,last=''
    setStatus('正在载入白模…');setWarning('')
    const report=(err:unknown)=>{
      if(abort.signal.aborted)return
      const error=err instanceof Error?err:Error(String(err))
      setStatus('舞台加载失败。请检查 WebGL 2 和模型资源。'+error.message)
      current.current.props.onError?.(error)
    }
    const draw=(time:number)=>{
      if(abort.signal.aborted||!stage)return
      try{stage.render(current.current,time);raf=requestAnimationFrame(draw)}catch(e){report(e)}
    }
    getWhiteModel(props.modelUrl,abort.signal).then(mesh=>{
      if(abort.signal.aborted){
        if(mesh)disposeModel(mesh)
        return
      }
      stage=new StageManager(host.current!,mesh,(message)=>{
        if(last!==message){last=message;setWarning(message)}
      })
      stage.render(current.current,performance.now())
      setStatus('');current.current.props.onReady?.()
      raf=requestAnimationFrame(draw)
    }).catch(report)
    return ()=>{cancelAnimationFrame(raf);abort.abort();stage?.dispose()}
  },[hasMotion,props.modelUrl])
  const overlay=!!left.value&&!!right.value&&props.layoutMode==='overlay'
  const message=[left.error?.message,right.error?.message,hasMotion?status:'',hasMotion?warning:''].filter(Boolean).join(' · ')
  const label=(s:string,x:number)=><span style={{position:'absolute',top:14,left:'calc('+x+'% + 16px)',padding:'4px 9px',borderRadius:6,font:'500 12px/1.5 "Segoe UI",sans-serif',color:'#f5f8ff',background:'#111929ac',pointerEvents:'none'}}>{s}</span>
  return <div className={props.className} role="region" aria-label="三维动作对照" style={{position:'relative',width:'100%',height:'100%',minHeight:200,overflow:'hidden',background:'radial-gradient(ellipse at 50% 42%,#43536d,#2b374e 45%,#192235 100%)'}}>
    <div ref={host} style={{position:'absolute',inset:0}}/>
    {overlay?label('青色参考 · 白色练习',0):<>
      {left.value&&label('参考动作',0)}
      {right.value&&label('我的动作',left.value?50:0)}
      {left.value&&right.value&&<div style={{position:'absolute',left:'50%',insetBlock:0,width:1,background:'#c4d9ff2e',pointerEvents:'none'}}/>}
    </>}
    {(message||!hasMotion)&&<div role={message?'alert':'status'} style={{position:'absolute',bottom:12,left:12,right:12,textAlign:'center',borderRadius:6,padding:'8px 12px',color:'white',fontSize:13,background:'#111929e0'}}>{message||'等待动作数据'}</div>}
  </div>
}
export default DanceStage3D
