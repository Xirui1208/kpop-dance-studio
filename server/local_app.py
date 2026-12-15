"""Windows local launcher. Uses the existing extraction environment and Edge app window."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import threading
import urllib.request

ROOT=Path(__file__).resolve().parents[1]
DATA=ROOT/'local-data'
STATE=DATA/'service.json'


def project_root():
    configured=os.environ.get('KPOP_SAM3D_PROJECT')
    candidates=([Path(configured)] if configured else [])+[ROOT/'extractor',ROOT,*ROOT.parents]
    for path in candidates:
        if (path/'motion_extractor').is_dir() and (path/'models/sam3d/model.ckpt').is_file():
            return path.resolve()
    raise RuntimeError('找不到完整 SAM3D 工程，请设置 KPOP_SAM3D_PROJECT。')


def open_window(url):
    edges=[Path(os.environ.get(key,''))/'Microsoft/Edge/Application/msedge.exe' for key in ('ProgramFiles(x86)','ProgramFiles','LOCALAPPDATA')]
    edge=next((path for path in edges if path.is_file()),None)
    if edge:
        subprocess.Popen([str(edge),'--app='+url,'--window-size=1400,950'])
    else:
        import webbrowser
        webbrowser.open(url)


def active():
    try:
        info=json.loads(STATE.read_text(encoding='utf-8'))
        with urllib.request.urlopen(f'http://127.0.0.1:{info["port"]}/api/health',timeout=2) as res:
            health=json.load(res)
        return info if health.get('instance')==info.get('instance') else None
    except (OSError,ValueError,KeyError): return None


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--no-window',action='store_true')
    parser.add_argument('--stop',action='store_true')
    parser.add_argument('--port',type=int,default=8064)
    args=parser.parse_args()
    DATA.mkdir(exist_ok=True)
    existing=active()
    if args.stop:
        if not existing: print('本机服务未运行。');return
        request=urllib.request.Request(f'http://127.0.0.1:{existing["port"]}/api/shutdown',data=b'',
            headers={'Authorization':'Bearer '+existing['token']},method='POST')
        with urllib.request.urlopen(request,timeout=5) as response: print(response.read().decode())
        return
    if existing:
        if not args.no_window: open_window(f'http://127.0.0.1:{existing["port"]}/')
        return
    project=project_root()
    for file in ['models/sam3d/assets/mhr_model.pt','sam3d_worker.py','vendor/sam_body4d/sam_3d_body/sam_3d_body/__init__.py']:
        if not (project/file).is_file(): raise FileNotFoundError(project/file)
    for tool in ('ffmpeg','ffprobe','wsl'):
        if not shutil.which(tool): raise RuntimeError('Missing '+tool)
    sys.path.insert(0,str(project))
    import onnxruntime
    if 'DmlExecutionProvider' not in onnxruntime.get_available_providers():
        raise RuntimeError('当前 Python 未安装 onnxruntime-directml，请使用提取工程的 .venv。')
    from motion_server import make_server
    # Reuse a free local port if the preferred one belongs to a different application.
    try: server=make_server(args.port,'sam3d',project,storage=DATA/'jobs')
    except OSError: server=make_server(0,'sam3d',project,storage=DATA/'jobs')
    server.shutdown_token=secrets.token_urlsafe(32)
    server.instance=secrets.token_hex(16)
    info={'port':server.server_port,'pid':os.getpid(),'token':server.shutdown_token,'instance':server.instance}
    STATE.write_text(json.dumps(info),encoding='utf-8')
    url=f'http://127.0.0.1:{server.server_port}/'
    print('KPOP local: '+url,flush=True)
    if not args.no_window: threading.Timer(.5,open_window,args=(url,)).start()
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally:
        server.server_close();server.jobs.close()
        if STATE.exists() and json.loads(STATE.read_text(encoding='utf-8')).get('instance')==server.instance:
            STATE.unlink()


if __name__=='__main__': main()
