"""Copied SAM model in existing WSL environment. --jobs reuses one loaded model."""
import os,sys,json,time,argparse,contextlib,io
from pathlib import Path
ROOT=Path(__file__).resolve().parent
os.environ['MPLCONFIGDIR']=str(ROOT/'tmp/sam3d_mpl')
os.environ['TORCH_HOME']=str(ROOT/'tmp/sam3d_torch')
os.environ['MOMENTUM_ENABLED']='0'
sys.path.insert(0,str(ROOT/'vendor/sam_body4d'))
sys.path.insert(0,str(ROOT/'vendor/sam_body4d/sam_3d_body'))
import numpy as np
import cv2
import torch
from sam_3d_body import load_sam_3d_body,SAM3DBodyEstimator
from sam3d_fast_inference import predict_body_batch


def process(estimator, source, out, indices, reference=False, batch_size=1):
    meta_path=source/'tracking.json' if (source/'tracking.json').exists() else source/'motion_data.json'
    metadata=json.loads(meta_path.read_text(encoding='utf-8'))
    selected=set(range(metadata['frame_count']) if indices is None else indices)
    out.mkdir(parents=True,exist_ok=True)
    if (out/'predictions.npz').exists(): raise FileExistsError(out/'predictions.npz')
    cap=cv2.VideoCapture(str(source/'normalized.mp4'));records=[];ids=[];elapsed=[]
    tick=time.perf_counter();decode_s=0
    torch.cuda.reset_peak_memory_stats()
    pending=[];batch_times=[]
    def flush():
        if not pending:return
        start=time.perf_counter()
        with contextlib.redirect_stdout(io.StringIO()):
            if reference:
                result=estimator.process_one_image(pending[0][1],bboxes=np.array([pending[0][2]],np.float32),inference_type='body')[0]
                keys=['pred_keypoints_3d','pred_keypoints_2d','pred_joint_coords','pred_global_rots',
                      'mhr_model_params','pred_cam_t','focal_length','shape_params','scale_params']
                results=[{k:np.asarray(result[k]) for k in keys}]
            else:
                results=predict_body_batch(estimator,[p[1] for p in pending],[p[2] for p in pending])
        torch.cuda.synchronize();duration=time.perf_counter()-start;batch_times.append(duration)
        elapsed.extend([duration/len(pending)]*len(pending))
        records.extend(results);ids.extend(p[0] for p in pending);pending.clear()
        if len(ids)%30==0:print('SAM',len(ids),'frames',flush=True)
    try:
        for index in range(metadata['frame_count']):
            start=time.perf_counter();ok,bgr=cap.read();decode_s+=time.perf_counter()-start
            if not ok: raise RuntimeError(f'Frame {index} not decoded')
            box=metadata['frames'][index]['target_bbox_xyxy']
            if index not in selected or box is None: continue
            pending.append((index,cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB),box))
            if len(pending)>=(1 if reference else batch_size):flush()
        flush()
    finally: cap.release()
    write_start=time.perf_counter()
    arrays={k:np.stack([r[k] for r in records]) for k in records[0]} if records else {}
    arrays.update(indices=np.array(ids,dtype=np.int32),elapsed_s=np.asarray(elapsed),
        peak_vram_bytes=np.full(len(ids),torch.cuda.max_memory_allocated(),dtype=np.int64))
    np.savez(out/'predictions.npz',**arrays)
    report={'worker_processing_s':time.perf_counter()-tick,'decode_s':decode_s,
        'write_s':time.perf_counter()-write_start,'inference_s':sum(elapsed),
        'predicted_frames':len(ids),'skipped_frames':metadata['frame_count']-len(ids),
        'median_frame_s':float(np.median(elapsed)) if elapsed else None,
        'peak_allocated_GB':torch.cuda.max_memory_allocated()/1e9,
        'peak_reserved_GB':torch.cuda.max_memory_reserved()/1e9,'reference_adapter':reference,
        'inference_batch_size':1 if reference else batch_size,
        'timing_note':'elapsed_s is batch compute time divided by actual batch size, not single-frame latency'}
    (out/'worker_run.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report),flush=True)


def main():
    p=argparse.ArgumentParser();p.add_argument('--indices');p.add_argument('--all',action='store_true')
    p.add_argument('--source',type=Path)
    p.add_argument('--output',type=Path)
    p.add_argument('--jobs',type=Path,help='JSON source/output pairs; load model once')
    p.add_argument('--reference',action='store_true')
    p.add_argument('--batch-size',type=int,choices=[1,2,4],default=1)
    args=p.parse_args()
    if not args.jobs and (args.source is None or args.output is None):
        p.error('Provide --jobs, or both --source and --output')
    t=time.perf_counter()
    model,cfg=load_sam_3d_body(str(ROOT/'models/sam3d/model.ckpt'),device='cuda',mhr_path=str(ROOT/'models/sam3d/assets/mhr_model.pt'))
    estimator=SAM3DBodyEstimator(model,cfg);load_s=time.perf_counter()-t
    print('MODEL LOADED',load_s,flush=True)
    jobs=json.loads(args.jobs.read_text(encoding='utf-8')) if args.jobs else [{'source':str(args.source),'output':str(args.output)}]
    for job in jobs:
        indices=job.get('indices',[int(x) for x in args.indices.split(',')] if args.indices else None)
        output=Path(job['output'])
        process(estimator,Path(job['source']),output,indices,job.get('reference',args.reference),job.get('batch_size',args.batch_size))
        (output/'worker_environment.json').write_text(json.dumps({'model_load_s':load_s,
            'torch':torch.__version__,'gpu':torch.cuda.get_device_name(),'jobs_in_process':len(jobs)}),encoding='utf-8')
    print('FINISHED',flush=True)

if __name__=='__main__': main()
