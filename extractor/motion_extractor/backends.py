from pathlib import Path
import sys
import time
import cv2
import numpy as np
from .geometry import coco_to_h36m

ROOT=Path(__file__).resolve().parents[1]

class CenterTracker:
    """Initialize near image center, then gated position/scale association.

    Never silently reinitialize to another person after a long disappearance.
    This is geometric tracking, not appearance re-identification.
    """
    def __init__(self):
        self.box=None; self.velocity=np.zeros(2); self.misses=0
        self.appearance=None

    @staticmethod
    def describe(frame,box):
        x1,y1,x2,y2=box; w=x2-x1; h=y2-y1
        a=max(0,int(x1+.22*w)); b=min(frame.shape[1],int(x2-.22*w))
        c=max(0,int(y1+.20*h)); d=min(frame.shape[0],int(y1+.48*h))
        if a>=b or c>=d: return None
        crop=cv2.cvtColor(frame[c:d,a:b],cv2.COLOR_BGR2LAB)
        hist=cv2.calcHist([crop],[0,1,2],None,[8,8,8],[0,256,0,256,0,256])
        return cv2.normalize(hist,None,alpha=1,norm_type=cv2.NORM_L1).flatten()

    def select(self,boxes,width,height,frame=None):
        boxes=np.asarray(boxes).reshape(-1,4)
        if not len(boxes):
            self.misses+=1; return None
        centers=(boxes[:,:2]+boxes[:,2:])/2
        sizes=np.maximum(boxes[:,2:]-boxes[:,:2],1)
        descriptions=[self.describe(frame,b) for b in boxes] if frame is not None else None
        if self.box is None:
            cost=np.abs(centers[:,0]/width-.5)+.15*np.abs(centers[:,1]/height-.5)
            k=int(cost.argmin())
        else:
            if self.misses>15: return None
            oldsize=np.maximum(self.box[2:]-self.box[:2],1)
            oldcenter=(self.box[:2]+self.box[2:])/2
            predicted=oldcenter+self.velocity*min(self.misses+1,4)
            distance=np.linalg.norm((centers-predicted)/oldsize,axis=1)
            scale=np.abs(np.log(sizes/oldsize)).mean(axis=1)
            appearance=np.zeros(len(boxes))
            if descriptions is not None and self.appearance is not None:
                appearance=np.array([cv2.compareHist(self.appearance,d,cv2.HISTCMP_BHATTACHARYYA)
                    if d is not None else 1 for d in descriptions])
            k=int((distance+.3*scale+2*appearance).argmin())
            if distance[k]>.75 or scale[k]>.7 or appearance[k]>.70:
                self.misses+=1; return None
            self.velocity=.7*self.velocity+.3*(centers[k]-oldcenter)/(self.misses+1)
        self.box=boxes[k].copy(); self.misses=0
        if self.appearance is None and descriptions is not None:
            self.appearance=descriptions[k]
        return k

class RTMBackend:
    def __init__(self,device='dml'):
        if device=='cuda':
            import torch  # Load CUDA/cuDNN DLLs before ORT on Windows.
        import onnxruntime as ort
        from rtmlib import YOLOX,RTMPose
        if device=='cuda' and not torch.cuda.is_available():
            raise RuntimeError('CUDA is required; use --device cpu explicitly for CPU execution')
        if device=='cuda' and hasattr(ort,'preload_dlls'): ort.preload_dlls()
        det=str(next((ROOT/'models/detector').rglob('*.onnx')))
        pose=str(next((ROOT/'models/pose').rglob('*.onnx')))
        self.det=YOLOX(det,model_input_size=(416,416),backend='onnxruntime',device='cpu' if device=='dml' else device)
        self.pose=RTMPose(pose,model_input_size=(192,256),backend='onnxruntime',device='cpu' if device=='dml' else device)
        if device=='dml':
            self.det.session=make_session(det,device)
            self.pose.session=make_session(pose,device)
        self.providers={'detector':self.det.session.get_providers(),'pose':self.pose.session.get_providers()}
        if device=='cuda' and any('CUDAExecutionProvider' not in p for p in self.providers.values()):
            raise RuntimeError('ONNX Runtime fell back to CPU; fix CUDA dependencies first')
        self.tracker=CenterTracker(); self.device=device
        self.assets=[Path(det),Path(pose)]

    def extract(self,path):
        cap=cv2.VideoCapture(str(path)); xy=[]; scores=[]; boxes=[]; candidates=[]
        try:
            while True:
                ok,frame=cap.read()
                if not ok: break
                h,w=frame.shape[:2]
                detected=self.det(frame)
                k=self.tracker.select(detected,w,h,frame)
                candidates.append(len(detected))
                if k is None:
                    xy.append(np.zeros((17,2))); scores.append(np.zeros(17)); boxes.append(None)
                else:
                    box=np.asarray(detected[k],float)
                    points,confidence=self.pose(frame,bboxes=[box.tolist()])
                    xy.append(points[0]); scores.append(confidence[0]); boxes.append(box.tolist())
                if len(xy)%60==0: print(f'2D: {len(xy)} frames',flush=True)
        finally: cap.release()
        return np.asarray(xy),np.asarray(scores),boxes,candidates

def make_session(path,device):
    import onnxruntime as ort
    provider={'dml':'DmlExecutionProvider','cuda':'CUDAExecutionProvider','cpu':'CPUExecutionProvider'}[device]
    if provider not in ort.get_available_providers(): raise RuntimeError(f'{provider} unavailable')
    options=ort.SessionOptions(); options.intra_op_num_threads=4
    options.log_severity_level=3
    options.enable_mem_pattern=False
    options.execution_mode=ort.ExecutionMode.ORT_SEQUENTIAL
    if device=='dml':
        from .gpu import best_adapter
        adapter=best_adapter()
        providers=[(provider,{'device_id':adapter['id']})]
    else: providers=[provider]
    session=ort.InferenceSession(str(path),sess_options=options,providers=providers)
    if provider not in session.get_providers(): raise RuntimeError(f'{provider} failed to initialize')
    return session

class MAGLifter:
    def __init__(self,device):
        self.device=device
        onnx=ROOT/'models/motionagformer-xs-dml-fixed.onnx'
        if onnx.exists():
            self.asset=onnx; self.session=make_session(onnx,device)
            self.input_name=self.session.get_inputs()[0].name
            self.session.run(None,{self.input_name:np.zeros((1,27,17,3),np.float32)})
            return
        import torch
        sys.path.insert(0,str(ROOT/'vendor/MotionAGFormer-master'))
        from model.MotionAGFormer import MotionAGFormer
        self.torch=torch; self.device=device
        torch.set_num_threads(4)
        self.model=MotionAGFormer(n_layers=12,dim_in=3,dim_feat=64,dim_rep=512,
            n_frames=27,neighbour_num=2,num_heads=8)
        self.asset=ROOT/'models/motionagformer-xs-h36m.pth.tr'
        # The original official checkpoint includes optimizer/numpy scalar state.
        # Only load the explicitly downloaded official artifact, never user-uploaded checkpoints.
        state=torch.load(self.asset,map_location='cpu',weights_only=False)
        self.model.load_state_dict({k.removeprefix('module.'):v for k,v in state['model'].items()},strict=True)
        self.model.to(device).eval()
        # First-call CUDA initialization is recorded separately from inference.
        with torch.inference_mode(): self.model(torch.zeros(1,27,17,3,device=device))
        if device=='cuda': torch.cuda.synchronize()

    def predict(self,xy,confidence,width,height):
        inp=np.concatenate([xy.copy(),confidence[...,None]],axis=-1).astype(np.float32)
        inp[...,:2]=inp[...,:2]/width*2-np.array([1,height/width])
        # 27-frame windows, stride 13, edge replication, weighted overlap-add.
        padded=np.pad(inp,((13,13),(0,0),(0,0)),mode='edge')
        starts=list(range(0,len(inp),13))
        weights=np.maximum(np.hanning(27),.05).astype(np.float32)
        accum=np.zeros((len(padded),17,3),np.float32); denom=np.zeros(len(padded),np.float32)
        if hasattr(self,'session'):
            batch_size=1  # Fixed shape export; predictable DirectML memory allocation.
        else: batch_size=16
        for b in range(0,len(starts),batch_size):
                indices=starts[b:b+batch_size]
                windows=[]
                for s in indices:
                    clip=padded[s:s+27]
                    if len(clip)<27: clip=np.pad(clip,((0,27-len(clip)),(0,0),(0,0)),mode='edge')
                    windows.append(clip)
                if hasattr(self,'session'):
                    out=self.session.run(None,{self.input_name:np.array(windows)})[0]
                else:
                    with self.torch.inference_mode():
                        out=self.model(self.torch.as_tensor(np.array(windows),device=self.device)).cpu().numpy()
                for s,pred in zip(indices,out):
                    n=min(27,len(padded)-s)
                    accum[s:s+n]+=pred[:n]*weights[:n,None,None]
                    denom[s:s+n]+=weights[:n]
        result=(accum/np.maximum(denom[:,None,None],1e-8))[13:13+len(inp)]
        result-=result[:,0:1]
        # Camera x right, y down, z away -> right-handed x right,y up,z toward viewer.
        result*=np.array([1,-1,-1],np.float32)
        return result

def mediapipe_extract(path):
    import os
    os.environ.setdefault('MPLCONFIGDIR',str(ROOT/'tmp/matplotlib'))
    import mediapipe as mp
    asset=ROOT/'models/pose_landmarker_full.task'
    options=mp.tasks.vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=asset.read_bytes()),
        running_mode=mp.tasks.vision.RunningMode.VIDEO,num_poses=3,
        min_pose_detection_confidence=.5,min_pose_presence_confidence=.5,
        min_tracking_confidence=.5)
    # Canonical 17-point mapping; synthesized pelvis, chest/spine/head are marked in schema.
    mapping={1:24,2:26,3:28,4:23,5:25,6:27,9:0,11:11,12:13,13:15,14:12,15:14,16:16}
    xy=[]; xyz=[]; scores=[]; boxes=[]; counts=[]; tracker=CenterTracker()
    cap=cv2.VideoCapture(str(path)); fps=cap.get(cv2.CAP_PROP_FPS)
    try:
        with mp.tasks.vision.PoseLandmarker.create_from_options(options) as model:
            while True:
                ok,frame=cap.read()
                if not ok: break
                h,w=frame.shape[:2]
                result=model.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB,
                    data=cv2.cvtColor(frame,cv2.COLOR_BGR2RGB)),round(len(xy)*1000/fps))
                pts=[np.array([[p.x*w,p.y*h] for p in pose]) for pose in result.pose_landmarks]
                bbs=[np.r_[p[11:29].min(0),p[11:29].max(0)] for p in pts]
                k=tracker.select(bbs,w,h,frame); counts.append(len(pts))
                a=np.zeros((17,2)); b=np.zeros((17,3)); c=np.zeros(17)
                if k is not None:
                    pp=pts[k]; ww=np.array([[p.x,p.y,p.z] for p in result.pose_world_landmarks[k]])
                    cc=np.array([min(p.visibility,p.presence) for p in result.pose_landmarks[k]])
                    for target,source in mapping.items(): a[target]=pp[source]; b[target]=ww[source]; c[target]=cc[source]
                    for target,source in [(0,[23,24]),(8,[11,12]),(10,[7,8])]:
                        a[target]=pp[source].mean(0); b[target]=ww[source].mean(0); c[target]=cc[source].min()
                    a[7]=(a[0]+a[8])/2; b[7]=(b[0]+b[8])/2; c[7]=min(c[0],c[8])
                    b-=b[0:1]; b*=np.array([1,-1,-1])
                    boxes.append(np.asarray(bbs[k]).tolist())
                else: boxes.append(None)
                xy.append(a); xyz.append(b); scores.append(c)
    finally: cap.release()
    return np.array(xy),np.array(xyz),np.array(scores),boxes,counts,asset
