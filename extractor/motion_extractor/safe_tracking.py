"""Conservative, causal identity/visibility gates; no model confidence is a guarantee."""
from dataclasses import dataclass, asdict
import cv2
import numpy as np
from .backends import CenterTracker


@dataclass
class GateConfig:
    mode: str = 'strict'
    appearance_limit: float = .52
    motion_limit: float = .55
    scale_limit: float = .40
    ambiguity_margin: float = .20
    pose_score: float = .35
    body_visible_fraction: float = .75
    torso_overlap_limit: float = .72
    confirmation_frames: int = 3
    max_lost_seconds: float = .5
    recovery_confirmation_frames: int = 5


class SafeTracker:
    def __init__(self, fps=30, config=None):
        self.config=config or GateConfig()
        self.max_misses=max(1,round(fps*self.config.max_lost_seconds))
        self.box=None; self.anchor=None; self.velocity=np.zeros(2)
        self.points=None; self.misses=0; self.streak=0; self.pending=None
        self.recovering=True
        self.scene_ended=False

    def reject(self, reason, metrics=None):
        self.misses+=1; self.streak=0; self.pending=None; self.recovering=True
        # A timeout means search, not permanent shutdown. Scene cuts remain terminal.
        return None, {'status':'searching' if self.misses>self.max_misses else 'uncertain',
                      'reason':reason,'metrics':metrics or {}}

    def select(self, frame, boxes, pose):
        """pose(box) returns COCO17 xy and scores. Commit state only after all gates pass."""
        c=self.config; h,w=frame.shape[:2]
        boxes=np.asarray(boxes,dtype=float).reshape(-1,4)
        if self.scene_ended: return None,{'status':'lost','reason':'scene_cut','metrics':{}}
        if not len(boxes): return self.reject('no_detection')
        centers=(boxes[:,:2]+boxes[:,2:])/2
        sizes=np.maximum(boxes[:,2:]-boxes[:,:2],1)
        appearances=[CenterTracker.describe(frame,b) for b in boxes]
        if self.box is None:
            k=int((np.abs(centers[:,0]/w-.5)+.15*np.abs(centers[:,1]/h-.5)).argmin())
            # Freeze the selected identity even if the first pose is unusable.
            self.box=boxes[k].copy(); self.anchor=appearances[k]
        if self.anchor is None: return self.reject('appearance_unavailable')
        size=np.maximum(self.box[2:]-self.box[:2],1)
        predicted=(self.box[:2]+self.box[2:])/2+self.velocity*min(self.misses+1,4)
        distance=np.linalg.norm((centers-predicted)/size,axis=1)
        scale=np.abs(np.log(sizes/size)).mean(axis=1)
        appearance=np.array([cv2.compareHist(self.anchor,a,cv2.HISTCMP_BHATTACHARYYA)
                             if a is not None else 1. for a in appearances])
        cost=distance+.3*scale+2*appearance
        order=np.argsort(cost); k=int(order[0]); box=boxes[k]
        metrics={'appearance_distance':float(appearance[k]),'motion_residual':float(distance[k]),
                 'scale_change':float(scale[k])}
        if self.misses>self.max_misses:
            if appearance[k]>.40 or distance[k]>.30:
                return self.reject('reacquisition_unconfirmed',metrics)
        for reason,value,limit in [('appearance_mismatch',appearance[k],c.appearance_limit),
                                   ('motion_jump',distance[k],c.motion_limit),
                                   ('scale_jump',scale[k],c.scale_limit)]:
            if value>limit: return self.reject(reason,metrics)
        if len(order)>1:
            other=int(order[1]); margin=float(cost[other]-cost[k]);metrics['candidate_margin']=margin
            if margin<c.ambiguity_margin and appearance[other]<c.appearance_limit and distance[other]<c.motion_limit:
                return self.reject('ambiguous_identity',metrics)
        points,scores=pose(box)
        points=np.asarray(points);scores=np.asarray(scores)
        if not np.isfinite(points).all() or not np.isfinite(scores).all():
            return self.reject('nonfinite_pose',metrics)
        inside=(points[:,0]>=1)&(points[:,0]<w-1)&(points[:,1]>=1)&(points[:,1]<h-1)
        visible=(scores>=c.pose_score)&inside&np.isfinite(points).all(axis=1)
        metrics['body_visible_fraction']=float(visible[5:].mean())
        metrics['torso_min_score']=float(scores[[5,6,11,12]].min())
        if not visible[[5,6,11,12]].all(): return self.reject('torso_unreliable',metrics)
        if visible[5:].mean()<c.body_visible_fraction: return self.reject('body_occluded_or_truncated',metrics)
        if not visible[[13,14,15,16]].all(): return self.reject('legs_occluded_or_truncated',metrics)
        bw,bh=box[2:]-box[:2]
        torso=box[:2]+np.array([.2*bw,.18*bh]); end=box[:2]+[.8*bw,.52*bh]
        overlaps=np.maximum(0,np.minimum(boxes[:,2:],end)-np.maximum(boxes[:,:2],torso)).prod(axis=1)
        overlaps[k]=0; overlap=float(overlaps.max()/max(np.prod(end-torso),1))
        metrics['torso_box_overlap']=overlap
        if overlap>c.torso_overlap_limit: return self.reject('crowded_torso',metrics)
        if self.points is not None and self.misses==0:
            delta=np.median(points[[5,6,11,12]]-self.points[[5,6,11,12]],axis=0)
            metrics['torso_jump']=float(np.linalg.norm((delta-self.velocity)/size))
            if metrics['torso_jump']>.30: return self.reject('pose_jump',metrics)
        if self.recovering:
            if self.pending is not None:
                shift=np.linalg.norm((centers[k]-(self.pending[:2]+self.pending[2:])/2)/size)
                if shift>.25: return self.reject('recovery_jump',metrics)
            self.pending=box.copy();self.streak+=1
            required=c.recovery_confirmation_frames if self.misses>self.max_misses else c.confirmation_frames
            if self.streak<required:
                return None,{'status':'confirming','reason':'confirming_identity','metrics':metrics}
            self.recovering=False
        previous=(self.box[:2]+self.box[2:])/2
        self.velocity=.7*self.velocity+.3*(centers[k]-previous)/max(self.misses+1,1)
        self.box=box.copy(); self.points=points.copy(); self.misses=0;self.streak=0;self.pending=None
        return box.tolist(),{'status':'tracking','reason':None,'metrics':metrics}


COCO_NAMES=['nose','left_eye','right_eye','left_ear','right_ear',
    'left_shoulder','right_shoulder','left_elbow','right_elbow','left_wrist','right_wrist',
    'left_hip','right_hip','left_knee','right_knee','left_ankle','right_ankle']


class SinglePersonTracker:
    """Single subject reconstruction: visibility evidence, no identity association.

    Missing extremities may be inferred by SAM. A largely missing torso or both
    entire legs has insufficient image support and stays null. No color anchor,
    person reidentification, position/scale gate or permanent lost state is used.
    """
    def __init__(self,fps=30,config=None):
        self.config=config or GateConfig(mode='single')
        self.streak=0;self.box=None;self.points=None;self.scene_ended=False

    def reject(self,reason,metrics=None):
        self.streak=0
        return None,{'status':'waiting_for_body','reason':reason,'metrics':metrics or {}}

    def select(self,frame,boxes,pose):
        c=self.config;h,w=frame.shape[:2]
        boxes=np.asarray(boxes,dtype=float).reshape(-1,4)
        if not len(boxes):return self.reject('no_detection')
        # Only choose the prominent central detection; never claim identity continuity.
        center=(boxes[:,:2]+boxes[:,2:])/2
        area=np.maximum(boxes[:,2:]-boxes[:,:2],0).prod(axis=1)
        cost=np.abs(center[:,0]/w-.5)+.15*np.abs(center[:,1]/h-.5)-.25*area/max(area.max(),1)
        box=boxes[int(cost.argmin())]
        points,scores=pose(box);points=np.asarray(points);scores=np.asarray(scores)
        metrics={'candidate_count':len(boxes),'identity_check':False}
        if points.shape!=(17,2) or scores.shape!=(17,) or not np.isfinite(points).all() or not np.isfinite(scores).all():
            return self.reject('nonfinite_pose',metrics)
        # Border predictions are weak evidence even when the 2D model scores them highly.
        mx=max(2.,w*.01);my=max(2.,h*.01)
        inside=(points[:,0]>=mx)&(points[:,0]<w-mx)&(points[:,1]>=my)&(points[:,1]<h-my)
        visible=(scores>=c.pose_score)&inside
        lower_support_before_margin=bool(visible[[13,14,15,16]].any())
        # A close-up can hallucinate knees on the bottom edge with high scores.
        # Require room around knee evidence; this still permits missing calves/ankles.
        torso_length=np.linalg.norm(points[[5,6]].mean(axis=0)-points[[11,12]].mean(axis=0))
        visible[[13,14]] &= points[[13,14],1] < h-max(my,.25*torso_length)
        torso=visible[[5,6,11,12]]
        metrics.update(body_visible_fraction=float(visible[5:].mean()),torso_visible_count=int(torso.sum()),
            keypoint_evidence={name:('supported_2d' if visible[i] else 'inferred') for i,name in enumerate(COCO_NAMES)},
            inferred_joints=[COCO_NAMES[i] for i in range(5,17) if not visible[i]])
        # Three torso anchors, including shoulder and hip evidence, support limited occlusion.
        if torso.sum()<3 or not torso[:2].any() or not torso[2:].any():
            return self.reject('torso_unreliable',metrics)
        if visible[5:].sum()<6:
            return self.reject('body_evidence_insufficient',metrics)
        # A head/torso close-up must not fabricate two entire legs. Missing ankles are fine.
        hip_room=h-float(points[[11,12],1].mean())
        if not visible[[13,14,15,16]].any() and not (lower_support_before_margin and hip_room>=.55*torso_length):
            return self.reject('lower_body_unavailable',metrics)
        self.streak+=1
        if self.streak<c.confirmation_frames:
            return None,{'status':'confirming_body','reason':'confirming_body','metrics':metrics}
        self.box=box.copy();self.points=points.copy()
        partial=bool(metrics['inferred_joints'])
        return box.tolist(),{'status':'partial' if partial else 'tracking','reason':None,'metrics':metrics}


def extract_guarded(backend, path, fps=30, config=None, *, start_frame=0):
    """An explicitly selected start keeps earlier timestamps but leaves their poses null."""
    if not isinstance(start_frame,int) or start_frame<0:
        raise ValueError('start_frame must be a nonnegative integer')
    config=config or GateConfig()
    if config.mode not in ('strict','single'):raise ValueError('Tracking mode must be strict or single')
    tracker=(SinglePersonTracker if config.mode=='single' else SafeTracker)(fps,config)
    cap=cv2.VideoCapture(str(path));frames=[];previous_scene=None
    try:
        while True:
            ok,image=cap.read()
            if not ok: break
            i=len(frames)
            if i<start_frame:
                frames.append({'index':i,'timestamp_s':i/fps,'target_bbox_xyxy':None,
                    'detected_person_count':None,'tracking_quality':{
                        'status':'excluded','reason':'before_selected_start','metrics':{}}})
                continue
            # Abrupt whole-scene replacement terminates identity; never bind to end cards.
            small=cv2.resize(image,(48,48)).astype(np.float32)/255
            if previous_scene is not None:
                change=float(np.abs(small-previous_scene).mean())
                changed=float((np.abs(small-previous_scene).mean(axis=2)>.25).mean())
                if change>.23 and changed>.50:
                    if config.mode=='strict':tracker.scene_ended=True
                    else:tracker.streak=0
            previous_scene=small
            boxes=backend.det(image) if not tracker.scene_ended else []
            def pose(box):
                xy,score=backend.pose(image,bboxes=[box.tolist()])
                return xy[0],score[0]
            box,quality=tracker.select(image,boxes,pose)
            i=len(frames)
            frames.append({'index':i,'timestamp_s':i/fps,'target_bbox_xyxy':box,
                'detected_person_count':len(boxes) if not tracker.scene_ended else None,'tracking_quality':quality})
    finally: cap.release()
    return frames,{**asdict(tracker.config),'start_frame':start_frame,
        'policy':'single-visibility-v2' if config.mode=='single' else 'strict-identity-v1'}
