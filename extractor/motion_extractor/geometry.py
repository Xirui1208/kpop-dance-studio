"""Skeleton conventions, confidence-aware filtering and bone rotations."""
import numpy as np
from scipy.spatial.transform import Rotation

NAMES = ['pelvis','right_hip','right_knee','right_ankle','left_hip','left_knee',
         'left_ankle','spine','chest','neck','head','left_shoulder','left_elbow',
         'left_wrist','right_shoulder','right_elbow','right_wrist']
PARENTS = np.array([-1,0,1,2,0,4,5,0,7,8,9,8,11,12,8,14,15])
REST = np.array([[0,0,0],[-1,0,0],[0,-1,0],[0,-1,0],[1,0,0],[0,-1,0],
                 [0,-1,0],[0,1,0],[0,1,0],[0,1,0],[0,1,0],[1,0,0],
                 [1,0,0],[1,0,0],[-1,0,0],[-1,0,0],[-1,0,0]],float)

def coco_to_h36m(x, score):
    # Match the official MotionAGFormer demo/lib/preprocess.py convention.
    y = np.zeros((*x.shape[:-2],17,2), np.float32)
    c = np.zeros(x.shape[:-1],np.float32)
    dst=[9,11,14,12,15,13,16,4,1,5,2,6,3]
    src=[0,5,6,7,8,9,10,11,12,13,14,15,16]
    y[...,dst,:]=x[...,src,:]; c[...,dst]=score[...,src]
    y[...,0,:]=x[...,11:13,:].mean(-2)
    shoulder=x[...,5:7,:].mean(-2)
    y[...,8,:]=shoulder+(x[...,0,:]-shoulder)/3
    y[...,7,:]=x[...,[5,6,11,12],:].mean(-2)
    y[...,10,0]=x[...,1:5,0].mean(-1)
    y[...,10,1]=x[...,1:3,1].sum(-1)-x[...,0,1]
    y[...,9,:]-=(y[...,9,:]-shoulder)/4
    y[...,7,0]+=2*(y[...,7,0]-y[...,[0,8],0].mean(-1))
    y[...,8,1]-=(x[...,1:3,1].mean(-1)-x[...,0,1])*2/3
    c[...,0]=score[...,11:13].min(-1)
    c[...,8]=score[...,[0,1,2,5,6]].min(-1)
    c[...,7]=score[...,[5,6,11,12]].min(-1)
    c[...,9]=score[...,[0,5,6]].min(-1)
    c[...,10]=score[...,0:5].min(-1)
    return y,c

def fill_short_gaps(x, valid, max_gap=3):
    x=x.copy(); valid=valid.copy(); filled=np.zeros_like(valid)
    for j in range(x.shape[1]):
        good=np.flatnonzero(valid[:,j])
        for a,b in zip(good[:-1],good[1:]):
            if 1 < b-a <= max_gap+1:
                for k in range(a+1,b):
                    x[k,j]=x[a,j]+(x[b,j]-x[a,j])*(k-a)/(b-a)
                    valid[k,j]=filled[k,j]=True
    return x,valid,filled

def one_euro(x, valid, fps, min_cutoff=1.5, beta=3.0):
    """Uses actual dt; resets independently after a missing joint."""
    out=x.copy(); previous=None; dx=np.zeros_like(x[0]); active=np.zeros(x.shape[1],bool)
    def alpha(cutoff):
        return 1/(1+fps/(2*np.pi*cutoff))
    for t,raw in enumerate(x):
        if previous is None:
            previous=raw.copy(); active=valid[t].copy(); continue
        continuing=active & valid[t]
        derivative=(raw-previous)*fps
        dx=alpha(1.)*derivative+(1-alpha(1.))*dx
        speed=np.linalg.norm(dx,axis=-1,keepdims=True)
        a=alpha(min_cutoff+beta*speed)
        out[t]=np.where(continuing[:,None],a*raw+(1-a)*out[t-1],raw)
        dx[~continuing]=0
        previous=raw.copy(); active=valid[t].copy()
    return out

def constrain_bones(x, valid):
    out=x.copy(); lengths=np.zeros(17)
    for j,p in enumerate(PARENTS):
        if p<0: continue
        v=x[:,j]-x[:,p]; n=np.linalg.norm(v,axis=-1)
        good=valid[:,j]&valid[:,p]&(n>1e-6)
        lengths[j]=np.median(n[good]) if good.any() else 0
        out[:,j]=out[:,p]+v/np.maximum(n[:,None],1e-8)*lengths[j]
        valid[:,j] &= valid[:,p] & (n>1e-6) & (lengths[j]>0)
    return out,lengths,valid

def align_vector(a,b):
    a=a/np.linalg.norm(a); b=b/max(np.linalg.norm(b),1e-8)
    cross=np.cross(a,b); dot=np.clip(a@b,-1,1)
    if dot < -0.999999:
        axis=np.cross(a,[1,0,0] if abs(a[0])<.9 else [0,1,0])
        return Rotation.from_rotvec(axis/np.linalg.norm(axis)*np.pi)
    q=np.r_[cross,1+dot]
    return Rotation.from_quat(q/max(np.linalg.norm(q),1e-8))

def bone_rotations(x,valid,lengths):
    """Incoming bone frames. Child rotation acts on its OWN rest offset.

    q_global[j]=q_global[parent]*q_local[j];
    p[j]=p[parent]+R(q_global[j])*rest_offset[j].
    This is a bone-frame convention, not an SMPL pose/standard BVH joint pose.
    Unobservable axial twist uses the minimal-rotation prior.
    """
    result=np.tile([0.,0.,0.,1.],(len(x),17,1)); max_error=0.
    for t,frame in enumerate(x):
        glob=[Rotation.identity() for _ in range(17)]; rebuilt=np.zeros((17,3))
        for j,p in enumerate(PARENTS):
            if p<0: continue
            if valid[t,j]:
                glob[j]=align_vector(REST[j],frame[j]-frame[p])
                result[t,j]=(glob[p].inv()*glob[j]).as_quat()
                rebuilt[j]=rebuilt[p]+glob[j].apply(REST[j]*lengths[j])
                max_error=max(max_error,float(np.linalg.norm(rebuilt[j]-frame[j])))
        if t:
            flip=np.sum(result[t]*result[t-1],axis=-1)<0
            result[t,flip]*=-1
    return result,max_error
