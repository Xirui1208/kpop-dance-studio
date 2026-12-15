import json
import shutil
import subprocess
from pathlib import Path
import cv2
import numpy as np
from .geometry import NAMES,PARENTS

def run(args):
    p=subprocess.run([str(a) for a in args],capture_output=True,encoding='utf-8',errors='replace')
    if p.returncode: raise RuntimeError(p.stderr[-4000:])
    return p.stdout

def probe(path):
    return json.loads(run(['ffprobe','-v','error','-show_streams','-show_format','-of','json',path]))

def normalize(source,dest,fps=30,mirror=False):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'): raise RuntimeError('Install ffmpeg and ffprobe on PATH')
    info=probe(source)
    streams=[s for s in info['streams'] if s['codec_type']=='video' and not s.get('disposition',{}).get('attached_pic')]
    if not streams: raise ValueError('No video stream found')
    stream=streams[0]
    # FFmpeg autorotates display metadata before filters. Convert SAR without distortion.
    filters=["scale=w='trunc(iw*sar/2)*2':h=ih",'setsar=1',
             "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
             'setpts=PTS-STARTPTS',f'fps={fps}']
    if mirror: filters.append('hflip')
    # Keep audio relative to video start, including a possible initial stream offset.
    start=float(stream.get('start_time',0))
    args=['ffmpeg','-y','-v','error','-i',source,'-map',f'0:{stream["index"]}','-map','0:a:0?',
          '-vf',','.join(filters),'-af',f'asetpts=PTS-{start}/TB,aresample=async=1:first_pts=0',
          '-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-c:a','aac',
          '-fps_mode','cfr','-map_metadata','-1','-metadata:s:v:0','rotate=0','-movflags','+faststart',dest]
    run(args)
    return info,probe(dest),start

def frame_pts(path):
    result=json.loads(run(['ffprobe','-v','error','-select_streams','v:0','-show_frames',
        '-show_entries','frame=best_effort_timestamp_time','-of','json',path]))
    return [float(x['best_effort_timestamp_time']) for x in result['frames'] if 'best_effort_timestamp_time' in x]

def color(j):
    return (255,185,40) if NAMES[j].startswith('left') else (60,100,255) if NAMES[j].startswith('right') else (100,230,130)

def draw_skeleton(img,points,valid):
    for j,p in enumerate(PARENTS):
        if p<0 or not(valid[j] and valid[p]): continue
        a=tuple(np.rint(points[p]).astype(int)); b=tuple(np.rint(points[j]).astype(int))
        cv2.line(img,a,b,color(j),2,cv2.LINE_AA); cv2.circle(img,b,3,color(j),-1)
    return img

def render(video,dest,xy,xyz,valid,boxes,fps):
    cap=cv2.VideoCapture(str(video)); w=int(cap.get(3)); h=int(cap.get(4))
    panel=max(360,w); outw=w+panel; outw+=outw%2
    args=['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','bgr24','-s',f'{outw}x{h}',
          '-r',str(fps),'-i','pipe:0','-i',str(video),'-map','0:v','-map','1:a?',
          '-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p',
          '-c:a','copy','-shortest','-movflags','+faststart',str(dest)]
    proc=subprocess.Popen(args,stdin=subprocess.PIPE,stderr=subprocess.PIPE)
    snapshots=[]; selected=set(np.linspace(0,len(xy)-1,6,dtype=int).tolist())
    finite=xyz[valid]
    scale=min(panel*.4,h*.38)/max(float(np.percentile(np.linalg.norm(finite,axis=-1),98)) if len(finite) else 1,.3)
    try:
        for t in range(len(xy)):
            ok,frame=cap.read()
            if not ok: raise RuntimeError('Preview frame count mismatch')
            draw_skeleton(frame,xy[t],valid[t])
            if boxes[t] is not None:
                b=np.rint(boxes[t]).astype(int); cv2.rectangle(frame,tuple(b[:2]),tuple(b[2:]),(80,230,100),1)
            pane=np.full((h,outw-w,3),(25,23,20),np.uint8)
            # Fixed oblique projection. Never follows the person's yaw or flips axes.
            projection=np.column_stack([.94*xyz[t,:,0]+.34*xyz[t,:,2],-xyz[t,:,1]])
            projection=projection*scale+np.array([panel/2,h*.54])
            draw_skeleton(pane,projection,valid[t])
            cv2.putText(pane,'3D / root relative',(12,25),cv2.FONT_HERSHEY_SIMPLEX,.55,(230,230,230),1,cv2.LINE_AA)
            cv2.putText(pane,'L: cyan   R: orange',(12,49),cv2.FONT_HERSHEY_SIMPLEX,.5,(230,230,230),1,cv2.LINE_AA)
            status='target: initial center' if boxes[t] is not None else 'target unavailable'
            cv2.putText(pane,f'{t/fps:.2f}s  {status}',(12,h-18),cv2.FONT_HERSHEY_SIMPLEX,.45,(230,230,230),1,cv2.LINE_AA)
            canvas=np.concatenate([frame,pane],axis=1)
            proc.stdin.write(canvas.tobytes())
            if t in selected: snapshots.append(canvas.copy())
        proc.stdin.close(); error=proc.stderr.read().decode(errors='replace'); proc.wait()
        if proc.returncode: raise RuntimeError(error)
    except Exception:
        proc.kill(); proc.wait(); raise
    finally: cap.release()
    sheet=np.concatenate([np.concatenate(snapshots[:3],axis=1),np.concatenate(snapshots[3:],axis=1)],axis=0) if len(snapshots)==6 else snapshots[0]
    cv2.imencode('.jpg',sheet)[1].tofile(str(dest.parent/'preview.jpg'))
