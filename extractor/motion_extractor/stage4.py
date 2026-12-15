"""Export SAM camera predictions into Stage4's position-driven, gap-aware contract."""
import argparse
import json
from pathlib import Path
import numpy as np

BODY={'left_shoulder':5,'right_shoulder':6,'left_elbow':7,'right_elbow':8,
      'left_wrist':62,'right_wrist':41,'left_hip':9,'right_hip':10,
      'left_knee':11,'right_knee':12,'left_ankle':13,'right_ankle':14,'neck':69}
DETAIL={'left_big_toe':15,'left_small_toe':16,'left_heel':17,
        'right_big_toe':18,'right_small_toe':19,'right_heel':20,
        'nose':0,'left_eye':1,'right_eye':2,'left_ear':3,'right_ear':4}
NAMES=['hips','spine','neck','head',*[k for k in BODY if k!='neck'],
       'left_foot','right_foot',*DETAIL]


def export_stage4(motion_path, destination=None):
    motion_path=Path(motion_path).resolve();folder=motion_path.parent
    meta=json.loads(motion_path.read_text(encoding='utf-8'))
    destination=Path(destination or folder/'stage4_motion.json')
    if len(meta['frames'])<2: raise ValueError('Stage4 requires at least two timeline frames')
    if meta['backend']!='sam3d-body': raise ValueError('Stage4 export currently requires SAM3D native predictions')
    raw={};ids={}
    if (folder/'predictions.npz').exists():
        with np.load(folder/'predictions.npz') as a: raw={k:a[k] for k in a.files}
        ids={int(i):row for row,i in enumerate(raw['indices'])}
    valid_indices=[f['index'] for f in meta['frames'] if f['valid']]
    camera={}
    for i in valid_indices:
        if i in ids:
            row=ids[i];p=raw['pred_keypoints_3d'][row];translation=raw['pred_cam_t'][row]
        else:
            with np.load(folder/f'frame_{i:06d}.npz') as a:
                p=a['pred_keypoints_3d'];translation=a['pred_cam_t']
        if not np.isfinite(p).all() or not np.isfinite(translation).all(): raise ValueError(f'Nonfinite frame {i}')
        camera[i]=(p+translation)*np.array([1.,-1.,-1.])
    # One fixed floor/translation for the whole sequence. Never flatten hips or ground each frame.
    # Prefer ankle-supported frames when estimating the floor of partially cropped videos.
    feet_supported=[f['index'] for f in meta['frames'] if f['valid'] and all(
        (f.get('tracking_quality') or {}).get('metrics',{}).get('keypoint_evidence',{}).get(name)=='supported_2d'
        for name in ('left_ankle','right_ankle'))]
    calibration=(feet_supported or valid_indices)[:max(1,round(meta['fps']))]
    ground=0.;horizontal=np.zeros(3)
    if calibration:
        feet=np.array([camera[i][[15,16,17,18,19,20],1].min() for i in calibration])
        ground=float(np.percentile(feet,5))
        horizontal=np.median([camera[i][[9,10]].mean(axis=0) for i in calibration],axis=0)
    offset=np.array([-horizontal[0],-ground,-horizontal[2]])
    frames=[]
    for f in meta['frames']:
        i=f['index'];ok=bool(f['valid']);joints={}
        if ok:
            p=camera[i]+offset
            joints={name:p[index] for name,index in {**BODY,**DETAIL}.items()}
            joints['hips']=p[[9,10]].mean(axis=0)
            joints['spine']=(joints['hips']+p[[5,6]].mean(axis=0))/2
            joints['head']=p[[3,4]].mean(axis=0)
            joints['left_foot']=p[[15,16]].mean(axis=0)
            joints['right_foot']=p[[18,19]].mean(axis=0)
            joints={name:np.round(joints[name],7).tolist() for name in NAMES}
        quality=f.get('tracking_quality') or {}
        frame={'frame_idx':i,'timestamp':f['timestamp_s'],'valid':ok,
               'invalid_reason':None if ok else quality.get('reason','unavailable'),'joints_3d':joints}
        evidence=quality.get('metrics',{}).get('keypoint_evidence')
        if ok and evidence:
            mapped={name:evidence.get(name,'unknown') for name in NAMES}
            for name in ('hips','spine','neck','head'):mapped[name]='derived'
            for side in ('left','right'):
                for part in ('foot','big_toe','small_toe','heel'):
                    # COCO does not observe these detailed joints independently.
                    mapped[f'{side}_{part}']='inferred' if evidence.get(f'{side}_ankle')=='inferred' else 'derived'
            frame['joint_evidence']=mapped
            frame['inferred_joints']=[name for name in NAMES if mapped[name]=='inferred']
        frames.append(frame)
    # Source mirroring is unknown: omit is_mirrored instead of claiming false.
    tracking_file=folder/'tracking.json'
    tracking=json.loads(tracking_file.read_text(encoding='utf-8')) if tracking_file.exists() else {}
    data={'schema_version':'stage4-motion-1.1','fps':meta['fps'],
          'duration':frames[-1]['timestamp']-frames[0]['timestamp'],'joint_names':NAMES,'frames':frames,
          'metadata':{'source_motion':'motion_data.json','video':'normalized.mp4',
             'video_time_offset_s':0,'source_video':meta.get('source_video'),
             'source_video_start_pts_s':tracking.get('source_video_start_pts_s'),
             'coordinates':{'x':'right','y':'up','z':'toward audience','units':'estimated_meters',
                'method':'SAM camera translation + one fixed estimated floor and horizontal origin',
                'translation_xyz':offset.tolist(),'calibration_frame_indices':calibration,
                'floor_estimated':True,'world_calibrated':False,'calibration_prefers_supported_ankles':bool(feet_supported)},
             'unmirror_applied':tracking.get('unmirror_applied',False),'source_mirror_state':'unknown',
             'gaps':'valid=false with an empty joints_3d object; preserve timestamps, hide model, never interpolate across gaps',
             'rotation':'position-driven; native MHR rotations are not mapped to Quaternius',
             'hands':'fine finger points intentionally omitted; body-only inference was used'}}
    data['metadata']['tracking_policy']=tracking.get('tracking_config',{}).get('policy','legacy')
    data['metadata']['joint_evidence_note']='supported_2d = 2D score and image-boundary heuristic, not guaranteed visibility; inferred = weak/missing 2D evidence; derived = no independent COCO observation; all 3D positions are model estimates'
    destination.parent.mkdir(parents=True,exist_ok=True)
    destination.write_text(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')),encoding='utf-8')
    return destination


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('motion');parser.add_argument('--output')
    a=parser.parse_args();print(export_stage4(a.motion,a.output))
