"""Local integration server. Python 3.9+, standard library. No public deployment."""
import argparse
import coach
import hashlib
import json
import logging
import math
import mimetypes
import re
import shutil
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
VIDEO = 'normalized.mp4'
MOTION = 'stage4_motion.json'
MAX_BODY = 64 * 1024 * 1024
PAGES_ORIGIN = 'https://xirui1208.github.io'
STATIC = {'docs/sam3d.json','index.html','app.js','api.js','motion.js','stage.js','stage-adapter.js','studio.css',
          'extract.js','upload.js','compare.js','keyframe.js','vendor/stage4.js','assets/studio.jpg'}
STATIC.update(f.relative_to(ROOT).as_posix() for f in (ROOT/'docs/vendor/vision').rglob('*')
              if f.suffix in {'.mjs','.js','.wasm','.task'})


def upload_parts(kind, body):
    if not kind.lower().startswith('multipart/form-data'):
        raise ValueError('请使用 multipart/form-data 上传。')
    msg = BytesParser(policy=default).parsebytes(
        ('Content-Type: '+kind+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+body)
    videos = [p for p in msg.iter_parts() if p.get_param('name',header='content-disposition')=='video']
    if len(videos)!=1:
        raise ValueError('请选择一段视频。')
    ext=Path(videos[0].get_filename() or 'video.mp4').suffix.lower()
    if ext not in {'.mp4','.mov','.m4v','.webm','.avi','.mkv'}:
        raise ValueError('请上传 MP4、MOV、M4V、WebM、AVI 或 MKV 视频。')
    payload=videos[0].get_payload(decode=True)
    if not payload:
        raise ValueError('视频为空。')
    options=[p for p in msg.iter_parts() if p.get_param('name',header='content-disposition')=='start_seconds']
    if len(options)>1: raise ValueError('开始时间只能设置一次。')
    start=float(options[0].get_payload(decode=True).decode('ascii')) if options else 0.
    if not math.isfinite(start) or start<0 or start>36000:
        raise ValueError('开始秒数须在 0–36000 之间。')
    filename=Path((videos[0].get_filename() or 'video').replace('\\','/')).name[:160]
    return ext,payload,start,filename


def video_part(kind,body):
    return upload_parts(kind,body)[:2]


def describe(out, job_id):
    video, motion=out/VIDEO, out/MOTION
    if not video.is_file() or not video.stat().st_size or not motion.is_file():
        raise ValueError('缺少标准化视频或 Stage4 动作。')
    data=json.loads(motion.read_text(encoding='utf-8-sig'))
    frames, fps=data['frames'], data['fps']
    if len(frames)<2 or not math.isfinite(fps) or fps<=0:
        raise ValueError('帧数或帧率异常。')
    if any(not math.isfinite(f['timestamp']) or f['timestamp']<0 or
           (i and f['timestamp']<=frames[i-1]['timestamp']) or
           (f.get('valid') is False and f['joints_3d']!={}) for i,f in enumerate(frames)):
        raise ValueError('时间戳或缺失帧异常。')
    valid=sum(f.get('valid',True) is not False for f in frames)
    if isinstance(data.get('metadata'),dict):
        data['metadata'].pop('source_video',None)
    data.pop('mesh_glb_url',None)
    motion.write_text(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')),encoding='utf8')
    path='/api/motion-jobs/'+job_id+'/files/'
    return dict(normalized_video_url=path+VIDEO,motion_url=path+MOTION,fps=fps,frame_count=len(frames),
                valid_frame_count=valid,missing_frame_count=len(frames)-valid,
                duration_seconds=round(frames[-1]['timestamp']+1/fps,6))


class Jobs:
    """One worker per process. Only publish the two final files after completion."""
    def __init__(self, mode, project=None, storage=None):
        self.mode=mode
        self.project=project
        self.pool=ThreadPoolExecutor(max_workers=1)
        self.lock=threading.Lock()
        self.items={}
        self.tmp=None if storage else tempfile.TemporaryDirectory(prefix='kpop-jobs-')
        self.root=Path(storage or self.tmp.name).resolve()
        self.root.mkdir(parents=True,exist_ok=True)
        self.cache={}
        if storage:
            for file in self.root.glob('*/job.json'):
                try:
                    item=json.loads(file.read_text(encoding='utf-8'))
                    jid=file.parent.name
                    if not re.fullmatch('[0-9a-f]{32}',jid) or item.get('job_id')!=jid: continue
                    if item['status'] in ('running','queued'):
                        item.update(status='failed',error={'code':'INTERRUPTED','message':'上次程序退出时任务尚未完成，请重新提交。'})
                    self.items[jid]=item
                except (ValueError,KeyError,OSError):
                    logging.exception('Cannot read saved job %s',file)

    def save(self,jid):
        target=self.root/jid/'job.json';temp=target.with_suffix('.tmp')
        temp.write_text(json.dumps({k:v for k,v in self.items[jid].items() if k!='finished'},ensure_ascii=False),encoding='utf-8')
        temp.replace(target)

    def listing(self):
        with self.lock:
            return sorted([dict(v) for v in self.items.values()],key=lambda v:v.get('created',0),reverse=True)

    def get(self,jid):
        with self.lock:
            item=self.items.get(jid)
            if not item:
                return None
            result={k:v for k,v in item.items() if k!='finished'}
            if item['status']=='running':
                try: result.update(json.loads((self.root/jid/'progress.json').read_text(encoding='utf-8')))
                except (OSError,ValueError): pass
            return result

    def close(self):
        self.pool.shutdown(wait=True,cancel_futures=True)
        if self.tmp: self.tmp.cleanup()

    def cleanup(self):
        if self.tmp is None: return  # Local desktop results survive restarts.
        with self.lock:
            expired=[jid for jid,item in self.items.items() if 'finished' in item and
                     time.monotonic()-item['finished']>3600]
            for jid in expired:
                self.cache={k:v for k,v in self.cache.items() if v!=jid}
                del self.items[jid]
                target=(self.root/jid).resolve()
                if target.parent!=self.root: raise ValueError('Invalid job path')
                shutil.rmtree(target,ignore_errors=True)

    def create(self,ext,payload,start_seconds=0.,filename='video'):
        digest=hashlib.sha256(b'single-visibility-v2'+payload+str(float(start_seconds)).encode()).digest()
        jid=uuid.uuid4().hex
        folder=self.root/jid
        with self.lock:
            old=self.cache.get(digest)
            if old in self.items and self.items[old]['status']!='failed':
                if 'finished' in self.items[old]:
                    self.items[old]['finished']=time.monotonic()
                return old
            if sum(v['status'] in ('running','queued') for v in self.items.values())>=32:
                raise ValueError('本地任务已满，请稍后再试或重启本地服务。')
            folder.mkdir()
            src=folder/('input'+ext)
            src.write_bytes(payload)
            self.cache[digest]=jid
            self.items[jid]=dict(job_id=jid,status='queued',mode=self.mode,filename=filename,
                start_seconds=start_seconds,created=time.time())
            self.save(jid)
        self.pool.submit(self.run,jid,src)
        return jid

    def run(self,jid,src):
        with self.lock:
            self.items[jid]['status']='running'
            self.save(jid)
        try:
            out=src.parent/'output'
            out.mkdir()
            with (src.parent/'worker.log').open('w',encoding='utf-8') as log:
                subprocess.run([sys.executable,'-u',str(Path(__file__).with_name('worker.py').resolve()),
                                str(src),str(out),str(self.items[jid]['start_seconds'])],
                               cwd=self.project,check=True,timeout=1800,stdout=log,stderr=subprocess.STDOUT)
            changes={'status':'succeeded','result':describe(out,jid)}
        except Exception:
            logging.exception('Motion job %s failed',jid)
            changes={'status':'failed','error':{'code':'EXTRACTION_FAILED',
                     'message':'提取失败，请检查 SAM3D 环境、视频和服务端日志。'}}
            try:
                message=json.loads((src.parent/'failure.json').read_text(encoding='utf-8'))['message']
                if message.startswith(('未找到可靠','Selected start')):
                    changes['error']['message']='开始时间超出了视频长度，请重新设置。' if message.startswith('Selected start') else message
            except (OSError,ValueError,KeyError): pass
        finally:
            src.unlink(missing_ok=True)
        with self.lock:
            self.items[jid].update(changes,finished=time.monotonic())
            self.save(jid)


class Handler(BaseHTTPRequestHandler):
    def pages_request(self):
        path = urlsplit(self.path).path
        return (self.server.allow_pages and self.server.jobs.mode == 'sam3d'
                and self.headers.get('Origin') == PAGES_ORIGIN
                and (path in {'/api/health', '/api/motion-jobs'} or path.startswith('/api/motion-jobs/')))

    def end_headers(self):
        if self.pages_request():
            self.send_header('Access-Control-Allow-Origin', PAGES_ORIGIN)
            self.send_header('Vary', 'Origin')
        super().end_headers()

    def do_OPTIONS(self):
        if not self.pages_request():
            return self.problem(403,'不支持该来源或路径。')
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods','GET, HEAD, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers','Content-Type, Range')
        self.end_headers()

    def reply(self,status,body):
        raw=json.dumps(body,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Content-Length',str(len(raw)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        if self.command!='HEAD':
            self.wfile.write(raw)

    def problem(self,code,message):
        self.reply(code,{'error':{'code':str(code),'message':message}})

    def do_POST(self):
        path=urlsplit(self.path).path
        if path=='/api/shutdown':
            token=getattr(self.server,'shutdown_token',None)
            if not token or not secrets.compare_digest(self.headers.get('Authorization',''),'Bearer '+token):
                return self.problem(403,'需要本机启动器凭证。')
            if any(item['status'] in ('queued','running') for item in self.server.jobs.listing()):
                return self.problem(409,'提取尚未结束，请等待任务完成后停止服务。')
            self.reply(200,{'message':'本机服务正在停止。'})
            threading.Thread(target=self.server.shutdown,daemon=True).start()
            return
        if path not in {'/api/motion-jobs','/api/coach'}:
            return self.problem(404,'没有此接口。')
        if path=='/api/motion-jobs' and self.server.jobs.mode!='sam3d':
            return self.problem(503,'未启动 SAM3D，请连接提取服务或导入同一任务的标准化视频与动作文件。')
        origin=self.headers.get('Origin')
        allowed={'http://127.0.0.1:'+str(self.server.server_port),'http://localhost:'+str(self.server.server_port)}
        if origin and origin not in allowed and not self.pages_request():
            return self.problem(403,'请从本地服务首页打开应用。')
        try:
            length=int(self.headers.get('Content-Length','0'))
            if path=='/api/coach':
                if not self.server.model:
                    return self.problem(503,'未启用本机视觉模型。')
                if not 0<length<=2*1024*1024 or self.headers.get_content_type()!='application/json':
                    return self.problem(422,'仅接收小于 2 MiB 的 JSON。')
                data=json.loads(self.rfile.read(length))
                if not isinstance(data,dict):
                    return self.problem(422,'请求格式异常。')
                try:
                    with self.server.coach_lock:
                        result=coach.advise(self.server.model,data)
                    return self.reply(200,result)
                except Exception:
                    logging.exception('Local vision feedback failed')
                    return self.problem(502,'未获得有效反馈，请检查本机视觉模型。')
            if not 0<length<=MAX_BODY:
                return self.problem(413,'请选择文件，整个请求不能超过 64 MiB。')
            self.server.jobs.cleanup()
            with self.server.upload:
                kind=self.headers.get('Content-Type','')
                payload=self.rfile.read(length)
                ext,content,start,filename=upload_parts(kind,payload)
                jid=self.server.jobs.create(ext,content,start,filename)
        except (ValueError,TypeError) as exc:
            return self.problem(422,str(exc))
        self.reply(202,dict(job_id=jid,status='queued'))

    def media(self,path):
        if not path.is_file():
            return self.problem(404,'文件不存在。')
        size=path.stat().st_size
        start,end,status=0,size-1,200
        if self.headers.get('Range'):
            match=re.fullmatch(r'bytes=(\d*)-(\d*)',self.headers['Range'])
            if match and (match[1] or match[2]):
                if match[1]:
                    start=int(match[1])
                    if match[2]:
                        end=min(end,int(match[2]))
                else:
                    start=max(size-int(match[2]),0)
            else:
                start=size
            if start>end:
                self.send_response(416)
                self.send_header('Content-Range','bytes */'+str(size))
                self.end_headers()
                return
            status=206
        with path.open('rb') as f:
            self.send_response(status)
            kind={'.mjs':'text/javascript','.wasm':'application/wasm','.task':'application/octet-stream','.js':'text/javascript','.mp4':'video/mp4','.webm':'video/webm',
                  '.json':'application/json','.css':'text/css','.html':'text/html; charset=utf-8'}
            self.send_header('Content-Type',kind.get(path.suffix) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
            self.send_header('Content-Length',str(end-start+1))
            self.send_header('Cache-Control','no-store')
            self.send_header('Accept-Ranges','bytes')
            if status==206:
                self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
            self.end_headers()
            if self.command=='HEAD':
                return
            f.seek(start)
            remaining=end-start+1
            while remaining:
                data=f.read(min(remaining,128*1024))
                if not data:
                    break
                try:
                    self.wfile.write(data)
                except (ConnectionResetError,BrokenPipeError):
                    break
                remaining-=len(data)

    def do_GET(self):
        jobs=self.server.jobs
        path=urlsplit(self.path).path
        if path=='/api/health':
            return self.reply(200,dict(status='ok',mode=jobs.mode,service='kpop',motion_jobs=jobs.mode=='sam3d',coach_model=self.server.model,local_desktop=True,instance=getattr(self.server,'instance',None)))
        if path=='/api/motion-jobs':
            return self.reply(200,{'jobs':jobs.listing()})
        if path.startswith('/api/'):
            jobs.cleanup()
            match=re.fullmatch(r'/api/motion-jobs/([0-9a-f]{32})(?:/files/(normalized\.mp4|stage4_motion\.json))?',path)
            item=jobs.get(match[1]) if match else None
            if not item:
                return self.problem(404,'任务不存在或已过期。')
            if not match[2]:
                return self.reply(200,item)
            if item['status']!='succeeded':
                return self.problem(409,'任务尚未成功。')
            return self.media(jobs.root/match[1]/'output'/match[2])
        name='index.html' if path=='/' else path[1:]
        if name not in STATIC:
            return self.problem(404,'资源不存在。')
        self.media(ROOT/name)

    do_HEAD=do_GET


def make_server(port=8000,mode='browser',project=None,model=None,allow_pages=False,storage=None):
    server=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    server.allow_pages=allow_pages
    server.jobs=Jobs(mode,project,storage)
    server.upload=threading.Lock()
    server.coach_lock=threading.Lock()
    server.model=model
    return server


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode',choices=['browser','sam3d'],default='browser')
    parser.add_argument('--project',type=Path,help='Root folder containing motion_extractor/')
    parser.add_argument('--port',type=int,default=8000)
    parser.add_argument('--allow-pages',action='store_true',help='Allow the group GitHub Pages origin for SAM3D requests')
    parser.add_argument('--coach-model',help='An installed local Ollama vision model')
    parser.add_argument('--storage',type=Path,help='Keep jobs and results in this local folder')
    args=parser.parse_args()
    if args.coach_model:
        try:
            coach.check_model(args.coach_model)
        except Exception as exc:
            parser.error('无法启用视觉教练。请确认 Ollama 正在运行，并选择已安装的本机视觉模型。'+str(exc))

    if args.mode=='sam3d' and (not args.project or not (args.project/'motion_extractor').is_dir()):
        parser.error('请用 --project 指向包含 motion_extractor 的原始提取项目根目录。')
    if args.allow_pages and args.mode!='sam3d':
        parser.error('--allow-pages 仅适用于原始 SAM3D 服务。')
    with make_server(args.port,args.mode,args.project,args.coach_model,args.allow_pages,args.storage) as server:
        print(f'KPOP · {args.mode} · http://127.0.0.1:{server.server_port}/',flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.jobs.close()
