"""SAM 3D Body adapter. Native MHR results are retained separately from display joints."""
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import time
import runpy
from contextlib import nullcontext
from collections import Counter
import numpy as np
from .geometry import NAMES, PARENTS

ROOT = Path(__file__).resolve().parents[1]


def map70(points):
    """Display-only H36M-like layout; central nodes are derived, not MHR joints."""
    result = np.zeros((*points.shape[:-2], 17, points.shape[-1]), dtype=points.dtype)
    result[..., [1,2,3,4,5,6,9,11,12,13,14,15,16], :] = points[..., [10,12,14,9,11,13,69,5,7,62,6,8,41], :]
    result[..., 0, :] = points[..., [9,10], :].mean(axis=-2)
    result[..., 8, :] = points[..., [5,6], :].mean(axis=-2)
    result[..., 7, :] = result[..., [0,8], :].mean(axis=-2)
    result[..., 10, :] = points[..., [3,4], :].mean(axis=-2)
    return result


def wsl_path(path):
    p = Path(path).resolve().as_posix()
    if len(p) < 3 or p[1:3] != ':/':
        raise ValueError('WSL launcher requires a local Windows drive path')
    return '/mnt/' + p[0].lower() + p[2:]


def export_results(source, out, preview=True):
    source, out = Path(source), Path(out)
    meta_path=source/'tracking.json' if (source/'tracking.json').exists() else source/'motion_data.json'
    meta = json.loads(meta_path.read_text(encoding='utf-8'))
    n = meta['frame_count']
    xyz70 = np.zeros((n,70,3), np.float32)
    xy70 = np.zeros((n,70,2), np.float32)
    native_positions = np.zeros((n,127,3), np.float32)
    native_rotations = np.zeros((n,127,3,3), np.float32)
    valid = np.zeros(n, bool)
    elapsed, memory, frames = [], [], []
    packed={}; rows={}
    if (out/'predictions.npz').exists():
        with np.load(out/'predictions.npz') as archive:
            packed={k:archive[k] for k in archive.files}
        rows={int(index):row for row,index in enumerate(packed['indices'])}
    for i, old in enumerate(meta['frames']):
        file = out/f'frame_{i:06d}.npz'
        frame = {'index':i,'timestamp_s':old['timestamp_s'],
                 'target_bbox_xyxy':old['target_bbox_xyxy'],'valid':False,
                 'raw_prediction_file':None,'joints_3d':None,'joints_2d_px':None,
                 'mhr_global_rotations_native':None,'mhr_model_params':None,
                 'tracking_quality':old.get('tracking_quality')}
        if old['target_bbox_xyxy'] is not None and (i in rows or file.exists()):
            reader=nullcontext({k:v[rows[i]] for k,v in packed.items()}) if i in rows else np.load(file)
            with reader as a:
                xyz70[i] = a['pred_keypoints_3d']
                xy70[i] = a['pred_keypoints_2d']
                native_positions[i] = a['pred_joint_coords']
                native_rotations[i] = a['pred_global_rots']
                if not all(np.isfinite(v).all() for v in (xyz70[i],xy70[i],native_rotations[i])):
                    raise ValueError(f'Nonfinite prediction: {i}')
                elapsed.append(float(a['elapsed_s'])); memory.append(int(a['peak_vram_bytes']))
                valid[i] = True
                frame.update(valid=True, raw_prediction_file='predictions.npz' if i in rows else file.name,
                    raw_prediction_row=rows.get(i),
                    mhr_global_rotations_native=a['pred_global_rots'].tolist(),
                    mhr_model_params=a['mhr_model_params'].tolist())
        frames.append(frame)
    xy = map70(xy70)
    xyz = map70(xyz70)
    xyz = (xyz-xyz[:,0:1])*np.array([1,-1,-1],np.float32)
    for i in np.flatnonzero(valid):
        frames[i]['joints_3d'] = xyz[i].tolist()
        frames[i]['joints_2d_px'] = xy[i].tolist()
    names = runpy.run_path(str(ROOT/'vendor/sam_body4d/sam_3d_body/sam_3d_body/metadata/mhr70.py'))['mhr_names']
    np.savez_compressed(out/'motion_arrays.npz',xyz=xyz,xyz_raw=xyz,xy=xy,
        valid=np.repeat(valid[:,None],17,axis=1),mhr70_camera_xyz=xyz70,
        mhr70_xy=xy70,mhr127_camera_xyz=native_positions,mhr127_native_global_rotations=native_rotations)
    report = {'frame_count':n,'predicted_frames':int(valid.sum()),'missing_frames':int((~valid).sum()),
        'inference_total_s':sum(elapsed),'median_frame_s':float(np.median(elapsed)) if elapsed else None,
        'peak_cuda_allocated_GB':max(memory,default=0)/1e9,
        'null_reasons':dict(Counter((x.get('tracking_quality') or {}).get('reason','not_tracked') for x in frames if not x['valid'])),
        'not_validated':['3D accuracy without ground truth','stationary jitter on a standing clip',
                         'target identity during occlusion','source mirror state'],
        'partial_reconstruction_frames':sum(x['valid'] and (x.get('tracking_quality') or {}).get('status')=='partial' for x in frames),
        'valid_meaning':'passed configured visibility/association gates and returned finite prediction; single mode performs no identity check; hidden joints may be inferred'}
    data = {'schema_version':'sam3d-1.1','backend':'sam3d-body','source_video':meta.get('source_video'),
        'normalized_video_path':'normalized.mp4','frame_count':n,'fps':meta['fps'],
        'width':meta['width'],'height':meta['height'],
        'coordinates':{'origin':'midpoint of MHR left/right hip keypoints','x':'image right','y':'up',
            'z':'toward camera','units':'estimated_meters','absolute_root_trajectory':False},
        'skeleton':{'joint_names':NAMES,'parents':PARENTS.tolist(),
            'note':'17 display joints; pelvis/spine/chest/head are averages; head is ear midpoint'},
        'native':{'keypoint_names':names,'keypoint_coordinates':'camera x right y down z away, estimated meters',
            'rotation_convention':'127 MHR global matrices in original MHR basis, NOT camera-converted or 17-joint local rotations',
            'rotation_basis_note':'upstream flips y/z for positions but leaves rotation matrices in native basis',
            'joint_order':'MHR asset native 127-joint order; retain supplied mhr_model.pt for interpretation',
            'raw_files':'predictions.npz: compact indexed predictions; legacy frame_NNNNNN.npz may include meshes'},
        'configuration':{'inference_type':'body','hand_refinement':False,'mask_condition':False,
            'fov':'default','diffusion_completion':False,'smoothing':False,'bone_constraints':False,
            'tracking':'single: visibility-only acquisition, no identity check, partial limbs inferred; strict: legacy identity gates; unavailable frames null',
            'tracking_thresholds':meta.get('tracking_config')},
        'quality_report':report,'frames':frames}
    if source.resolve()!=out.resolve():
        shutil.copy2(source/'normalized.mp4',out/'normalized.mp4')
    (out/'motion_data.json').write_text(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')),encoding='utf-8')
    (out/'report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf-8')
    from .stage4 import export_stage4
    if n>=2: export_stage4(out/'motion_data.json')
    if preview:
        from .sam3d_preview import render_comparison
        render_comparison(out, source, xy, xyz, valid, meta['fps'])
    return out/'motion_data.json'


def prepare_video(video_path, output_dir=None, fps=30, unmirror=False, tracking_mode="single", start_seconds=0):
    """Windows detector + existing WSL CUDA environment. Each run gets isolated raw files."""
    from .media import normalize
    from .backends import RTMBackend
    source = Path(video_path).resolve()
    if not source.is_file(): raise FileNotFoundError(source)
    if fps <= 0 or fps > 120: raise ValueError('fps must be in (0,120]')
    if tracking_mode not in ('strict','single'): raise ValueError('tracking_mode must be strict or single')
    if not math.isfinite(start_seconds) or start_seconds<0: raise ValueError('start_seconds must be finite and nonnegative')
    out = Path(output_dir or source.parent/'output'/f'{source.stem}_sam3d').resolve()
    out.mkdir(parents=True,exist_ok=True)
    # Refuse stale predictions from a previous video/settings rather than silently reuse them.
    if any(out.glob('frame_*.npz')) or (out/'predictions.npz').exists():
        raise FileExistsError(f'{out} already contains raw predictions; choose a new output directory')
    if source == out/'normalized.mp4': raise ValueError('Output would overwrite input')
    t = time.perf_counter()
    _, info, source_start = normalize(source,out/'normalized.mp4',fps,unmirror)
    normalize_s=time.perf_counter()-t
    stream = next(s for s in info['streams'] if s['codec_type']=='video')
    backend = RTMBackend('dml')
    from .safe_tracking import extract_guarded, GateConfig
    frames,config=extract_guarded(backend,out/'normalized.mp4',fps,GateConfig(mode=tracking_mode),start_frame=math.ceil(start_seconds*fps))
    if not frames: raise RuntimeError('No video frames decoded')
    if start_seconds>=len(frames)/fps: raise ValueError('Selected start is outside the video')
    meta = {'source_video':str(source),'frame_count':len(frames),'fps':fps,
        'width':stream['width'],'height':stream['height'],
        'frames':frames,'tracking_config':config,'unmirror_applied':unmirror,
        'source_video_start_pts_s':source_start}
    (out/'tracking.json').write_text(json.dumps(meta,allow_nan=False),encoding='utf-8')
    del backend
    return out,{'preprocess_s':normalize_s,'detect_track_load_s':time.perf_counter()-t-normalize_s}


def extract_motions(video_paths, output_dirs, fps=30, unmirror=False, preview=False, inference_batch_size=4, tracking_mode="single", start_seconds=0):
    """A video batch shares one SAM process/model load. Every video has an independent tracker."""
    if len(video_paths)!=len(output_dirs) or not video_paths: raise ValueError('Matching nonempty video/output lists required')
    if inference_batch_size not in (1,2,4): raise ValueError('inference_batch_size must be 1, 2 or 4')
    if len({str(Path(p).resolve()) for p in output_dirs})!=len(output_dirs): raise ValueError('Output directories must be unique')
    start=time.perf_counter()
    prepared=[prepare_video(v,o,fps,unmirror,tracking_mode,start_seconds) for v,o in zip(video_paths,output_dirs)]
    python = os.environ.get('SAM3D_WSL_PYTHON','/home/yifan/miniconda3/envs/body4d/bin/python')
    distro = os.environ.get('SAM3D_WSL_DISTRO','Ubuntu-20.04')
    jobs=[]
    for out,_ in prepared:
        meta=json.loads((out/'tracking.json').read_text())
        if any(f['target_bbox_xyxy'] is not None for f in meta['frames']):
            jobs.append({'source':wsl_path(out),'output':wsl_path(out),'batch_size':inference_batch_size})
    jobfile=prepared[0][0]/'worker_jobs.json';jobfile.write_text(json.dumps(jobs),encoding='utf-8')
    worker_start=time.perf_counter()
    if jobs:
        subprocess.run(['wsl','-d',distro,'--',python,'-B',wsl_path(ROOT/'sam3d_worker.py'),
            '--jobs',wsl_path(jobfile)],check=True)
    worker_s=time.perf_counter()-worker_start
    results=[]
    for out,timings in prepared:
        export_start=time.perf_counter();results.append(export_results(out,out,preview))
        timings.update(export_s=time.perf_counter()-export_start,shared_worker_wall_s=worker_s,
            batch_size_videos=len(prepared),unmirror_applied=unmirror,wsl_distro=distro)
        (out/'execution.json').write_text(json.dumps(timings,indent=2),encoding='utf-8')
    (prepared[0][0]/'batch_execution.json').write_text(json.dumps({'total_wall_s':time.perf_counter()-start,
        'video_count':len(prepared)}),encoding='utf-8')
    return results


def extract_motion(video_path, output_dir=None, fps=30, unmirror=False, preview=True, inference_batch_size=4, tracking_mode="single", start_seconds=0):
    out=output_dir or Path(video_path).resolve().parent/'output'/f'{Path(video_path).stem}_sam3d'
    return extract_motions([video_path],[out],fps,unmirror,preview,inference_batch_size,tracking_mode,start_seconds)[0]
