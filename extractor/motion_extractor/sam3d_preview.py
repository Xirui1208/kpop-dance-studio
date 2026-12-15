"""Fixed-scale front/side views: never autoscale individual frames."""
import subprocess
import json
import cv2
import numpy as np
from .media import draw_skeleton


def body_height(x):
    # Same anatomical path for both models; one median scale per sequence.
    return (np.linalg.norm(x[:,10]-x[:,0],axis=-1)+
        (np.linalg.norm(x[:,2]-x[:,1],axis=-1)+np.linalg.norm(x[:,3]-x[:,2],axis=-1)+
         np.linalg.norm(x[:,5]-x[:,4],axis=-1)+np.linalg.norm(x[:,6]-x[:,5],axis=-1))/2)


def render_comparison(out, baseline, xy, xyz, valid, fps):
    cap = cv2.VideoCapture(str(out/'normalized.mp4'))
    tracking=json.loads((out/'tracking.json').read_text(encoding='utf-8'))['frames'] if (out/'tracking.json').exists() else None
    width, height = int(cap.get(3)), int(cap.get(4))
    panel = 300
    old = old_valid = None
    if baseline.resolve()!=out.resolve() and (baseline/'motion_arrays.npz').exists():
        with np.load(baseline/'motion_arrays.npz') as a:
            old=a['xyz'].copy(); old_valid=a['valid'].copy()
    sam_scale = height*.78 / np.median(body_height(xyz[valid])) if valid.any() else 1
    if valid.any():
        # Fit both fixed views over the whole sequence; never clip an extended arm.
        extent=np.abs(xyz[valid]).max(axis=(0,1))
        sam_scale=min(sam_scale,panel*.44/max(extent[0],extent[2],.01),height*.42/max(extent[1],.01))
    old_scale = height*.78 / np.median(body_height(old[old_valid.all(axis=1)])) if old is not None else None
    columns = 3 if old is not None else 2
    output_width = width+panel*columns
    args=['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','bgr24','-s',f'{output_width}x{height}',
        '-r',str(fps),'-i','pipe:0','-i',str(out/'normalized.mp4'),'-map','0:v','-map','1:a?',
        '-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p',
        '-c:a','copy','-shortest','-movflags','+faststart',str(out/'preview.mp4')]
    proc=subprocess.Popen(args,stdin=subprocess.PIPE,stderr=subprocess.PIPE)
    snapshots=[]
    selected=set(np.linspace(0,len(xyz)-1,6,dtype=int))
    try:
        for i in range(len(xyz)):
            ok,frame=cap.read()
            if not ok: raise RuntimeError(f'Cannot decode frame {i}')
            draw_skeleton(frame,xy[i],np.full(17,valid[i]))
            views=[('SAM raw / front',xyz[i],np.full(17,valid[i]),sam_scale,0),
                   ('SAM raw / side',xyz[i],np.full(17,valid[i]),sam_scale,2)]
            if old is not None:
                views.append(('Old MAG / front',old[i],old_valid[i],old_scale,0))
            canvases=[frame]
            for label,points,mask,scale,axis in views:
                pane=np.full((height,panel,3),23,np.uint8)
                coords=np.column_stack([points[:,axis],-points[:,1]])*scale+[panel/2,height*.55]
                draw_skeleton(pane,coords,mask)
                cv2.putText(pane,label,(12,24),cv2.FONT_HERSHEY_SIMPLEX,.55,(240,240,240),1,cv2.LINE_AA)
                cv2.putText(pane,'L cyan / R orange',(12,46),cv2.FONT_HERSHEY_SIMPLEX,.45,(220,220,220),1)
                if valid[i] and tracking:
                    inferred=tracking[i]['tracking_quality'].get('metrics',{}).get('inferred_joints',[])
                    if inferred:
                        cv2.putText(pane,'PARTIAL: model-inferred joints',(12,66),cv2.FONT_HERSHEY_SIMPLEX,.40,(80,190,240),1)
                        names=', '.join(inferred).replace('left_','L ').replace('right_','R ')
                        cv2.putText(pane,names[:49],(12,84),cv2.FONT_HERSHEY_SIMPLEX,.34,(80,190,240),1)
                cv2.putText(pane,f'{i/fps:.2f}s | fixed sequence scale',(12,height-25),cv2.FONT_HERSHEY_SIMPLEX,.4,(220,220,220),1)
                if not mask.any():
                    cv2.putText(pane,'NO TRUSTED POSE',(20,height//2),cv2.FONT_HERSHEY_SIMPLEX,.55,(130,130,230),1)
                    if tracking:
                        reason=tracking[i]['tracking_quality']['reason'] or 'no_prediction'
                        cv2.putText(pane,reason,(12,height//2+25),cv2.FONT_HERSHEY_SIMPLEX,.38,(180,180,230),1)
                canvases.append(pane)
            canvas=np.concatenate(canvases,axis=1)
            proc.stdin.write(canvas.tobytes())
            if i in selected: snapshots.append(canvas.copy())
        proc.stdin.close()
        error=proc.stderr.read().decode(errors='replace');proc.wait()
        if proc.returncode: raise RuntimeError(error)
    except Exception:
        proc.kill();proc.wait();raise
    finally:
        cap.release()
    if snapshots:
        cv2.imencode('.jpg',np.concatenate(snapshots,axis=0))[1].tofile(str(out/'preview.jpg'))
