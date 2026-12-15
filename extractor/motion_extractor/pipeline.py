import argparse
import hashlib
import json
import time
from pathlib import Path
import numpy as np
from .geometry import NAMES,PARENTS,REST,coco_to_h36m,fill_short_gaps,one_euro,constrain_bones,bone_rotations
from .media import normalize,frame_pts,render

def masked_list(array,valid):
    return [np.round(a,6).tolist() if ok else None for a,ok in zip(array,valid)]

def extract_motion(video_path,output_dir=None,backend='rtmpose',device='dml',fps=30,
                   unmirror=False,preview=True,min_confidence=.3,sam_batch_size=4,tracking_mode="single"):
    if backend=='sam3d':
        from .sam3d import extract_motion as extract_sam3d
        return extract_sam3d(video_path,output_dir,fps,unmirror,preview,sam_batch_size,tracking_mode)
    source=Path(video_path).resolve()
    if not source.is_file(): raise FileNotFoundError(source)
    if fps<=0 or fps>120: raise ValueError('fps must be in (0,120]')
    if backend not in ('rtmpose','mediapipe'): raise ValueError('Unknown backend')
    out=Path(output_dir or source.parent/'output'/f'{source.stem}_{backend}').resolve()
    out.mkdir(parents=True,exist_ok=True)
    if source==out/'normalized.mp4': raise ValueError('Output would overwrite input video')
    start=time.perf_counter(); timings={}
    original,normalized,source_start=normalize(source,out/'normalized.mp4',fps,unmirror)
    stream=next(s for s in normalized['streams'] if s['codec_type']=='video')
    w,h=stream['width'],stream['height']
    pts=np.asarray(frame_pts(source)); timings['preprocess_s']=time.perf_counter()-start
    tick=time.perf_counter(); providers={}; assets=[]
    from .backends import RTMBackend,MAGLifter,mediapipe_extract
    if backend=='rtmpose':
        two_d=RTMBackend(device); lifter=MAGLifter(device)
        timings['model_load_and_warmup_s']=time.perf_counter()-tick
        tick=time.perf_counter()
        coco,confidence,boxes,counts=two_d.extract(out/'normalized.mp4')
        if not len(coco): raise RuntimeError('No decoded video frames')
        xy,confidence=coco_to_h36m(coco,confidence)
        timings['detect_and_2d_s']=time.perf_counter()-tick
        measured=(confidence>=min_confidence)&np.isfinite(xy).all(-1)
        xy_filled,usable,interpolated=fill_short_gaps(xy,measured,max_gap=max(1,round(fps*.1)))
        # Missing positions are zeroed ONLY for the model input, never emitted as valid.
        model_xy=np.where(usable[...,None],xy_filled,np.array([w/2,h/2]))
        model_conf=np.where(usable,np.maximum(confidence,.1),0)
        tick=time.perf_counter(); raw=np.zeros((len(xy),17,3),np.float32)
        active=usable[:,0]
        edges=np.diff(np.r_[False,active,False].astype(int))
        for a,b in zip(np.flatnonzero(edges==1),np.flatnonzero(edges==-1)):
            raw[a:b]=lifter.predict(model_xy[a:b],model_conf[a:b],w,h)
        timings['lift_3d_s']=time.perf_counter()-tick
        providers=two_d.providers; providers['lifter']=lifter.session.get_providers()
        if device=='dml':
            from .gpu import best_adapter
            providers['adapter']=best_adapter()
        assets=two_d.assets+[lifter.asset]
        units='model_relative_units'; scale_note='Not calibrated meters; H36M pretrained model-relative output'
    else:
        xy,raw,confidence,boxes,counts,asset=mediapipe_extract(out/'normalized.mp4')
        if not len(xy): raise RuntimeError('No decoded video frames')
        timings['mediapipe_load_and_inference_s']=time.perf_counter()-tick
        measured=(confidence>=min_confidence)&np.isfinite(raw).all(-1)
        raw,usable,interpolated=fill_short_gaps(raw,measured,max_gap=max(1,round(fps*.1)))
        xy_filled,_,_=fill_short_gaps(xy,measured,max_gap=max(1,round(fps*.1)))
        providers={'mediapipe':'CPU'}; assets=[asset]
        units='estimated_meters'; scale_note='Monocular metric estimate, not calibrated motion capture'
    if not usable[:,0].any(): raise RuntimeError('No reliable center-person pose found')
    tick=time.perf_counter()
    # Root must be reliable for root-relative motion. Missing parents invalidate descendants.
    usable &= usable[:,0:1]
    smoothed=one_euro(raw,usable,fps,min_cutoff=1.5,beta=3.)
    smoothed-=smoothed[:,0:1]
    constrained,lengths,valid=constrain_bones(smoothed,usable.copy())
    rotations,fk_error=bone_rotations(constrained,valid,lengths)
    timings['postprocess_s']=time.perf_counter()-tick
    # Separate raw observations from interpolated, structurally valid output.
    np.savez_compressed(out/'motion_arrays.npz',xy_raw=xy,xy=xy_filled,xyz_raw=raw,
        xyz=constrained,confidence=confidence,valid=valid,interpolated=interpolated,
        bone_local_quaternions=rotations)
    frames=[]
    for i in range(len(raw)):
        t=i/fps; source_t=source_start+t
        nearest=int(np.abs(pts-source_t).argmin()) if len(pts) else None
        frames.append({'index':i,'timestamp_s':round(t,9),'source_nearest_pts_s':float(pts[nearest]) if nearest is not None else None,
            'target_bbox_xyxy':boxes[i],'detected_person_count':counts[i],
            'joints_2d_px':masked_list(xy_filled[i],valid[i]),
            'joints_3d_raw':masked_list(raw[i],measured[i] & usable[i,0]),
            'joints_3d':masked_list(constrained[i],valid[i]),
            'bone_local_quaternions_xyzw':masked_list(rotations[i],valid[i]),
            'confidence_2d_or_visibility':np.round(confidence[i],4).tolist(),
            'valid':valid[i].tolist(),'interpolated':interpolated[i].tolist()})
    data={'schema_version':'1.0','backend':backend,'source_video':str(source),
        'normalized_video_path':'normalized.mp4','fps':fps,'width':w,'height':h,'frame_count':len(raw),
        'source_metadata':original,'source_time_mapping':'nearest original PTS to source_start + output_time; not exact frame provenance',
        'coordinates':{'origin':'pelvis','x':'image right','y':'up','z':'toward camera','handedness':'right',
            'units':units,'scale_note':scale_note,'absolute_root_trajectory':False,'unmirror_applied':unmirror,
            'input_mirror_state':'user_assumed_mirrored' if unmirror else 'unknown_not_modified'},
        'skeleton':{'joint_names':NAMES,'parents':PARENTS.tolist(),'bone_lengths':lengths.tolist(),
            'rest_offsets':(REST*lengths[:,None]).tolist(),
            'rotation_convention':'incoming-bone frame: G[j]=G[parent]*Q[j]; p[j]=p[parent]+G[j]*rest_offset[j]',
            'rotation_limitations':'minimal swing, axial twist not observed; root orientation identity; not SMPL/BVH joint rotations'},
        'tracking':{'initial_selection':'nearest bbox center to image center','association':'gated position, velocity, scale and fixed torso LAB histogram',
            'appearance_reidentification':'color only, not face identity','lost_target':'null frames; no reinitialization after >15 failed detections'},
        'postprocess':{'filter':'One Euro','min_cutoff_hz':1.5,'beta':3.,'max_interpolation_s':.1,
            'confidence_threshold':min_confidence,'fixed_bone_lengths':True},
        'execution_providers':providers,
        'model_assets':[{'file':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in assets],
        'frames':frames}
    tick=time.perf_counter()
    if preview: render(out/'normalized.mp4',out/'preview.mp4',xy_filled,constrained,valid,boxes,fps)
    timings['preview_s']=time.perf_counter()-tick
    timings['total_before_json_write_s']=time.perf_counter()-start
    report={'frame_count':len(raw),'duration_s':len(raw)/fps,'valid_joint_fraction':float(valid.mean()),
        'tracked_frames':sum(b is not None for b in boxes),'missing_target_frames':sum(b is None for b in boxes),
        'interpolated_joint_count':int(interpolated.sum()),'fk_max_error':fk_error,
        'timings':timings,'execution_providers':providers,
        'not_validated':['true 3D accuracy (no ground truth)','stationary jitter (sample is dancing)',
                         'anatomical left/right before unknown source mirroring','appearance identity under crossing/occlusion']}
    data['quality_report']=report
    (out/'motion_data.json').write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False),encoding='utf-8')
    (out/'report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False),encoding='utf-8')
    (out/'error.json').unlink(missing_ok=True)
    print(json.dumps(report,indent=2),flush=True)
    return out/'motion_data.json'

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('video'); parser.add_argument('--output'); parser.add_argument('--backend',choices=['rtmpose','mediapipe','sam3d'],default='rtmpose')
    parser.add_argument('--device',choices=['dml','cuda','cpu'],default='dml'); parser.add_argument('--fps',type=float,default=30)
    parser.add_argument('--unmirror',action='store_true'); parser.add_argument('--no-preview',action='store_true')
    parser.add_argument('--sam-batch-size',type=int,choices=[1,2,4],default=4)
    parser.add_argument("--tracking-mode",choices=["strict","single"],default="single")
    a=parser.parse_args()
    try:
        path=extract_motion(a.video,a.output,a.backend,a.device,a.fps,a.unmirror,not a.no_preview,sam_batch_size=a.sam_batch_size,tracking_mode=a.tracking_mode)
        print(f'Output: {path}')
    except Exception as e:
        error={'error':type(e).__name__,'message':str(e)}
        if a.output:
            p=Path(a.output); p.mkdir(parents=True,exist_ok=True)
            (p/'error.json').write_text(json.dumps(error,ensure_ascii=False,indent=2),encoding='utf-8')
        raise
