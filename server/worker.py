"""Run only from the local server, using member 1's original Python environment."""
import sys
import json
import os
import subprocess
import time
from pathlib import Path


def run(video, directory, start_seconds='0'):
    # The parent sets cwd to the original project root for vendor/WSL relative paths.
    sys.path.insert(0,str(Path.cwd()))
    from motion_extractor.sam3d import prepare_video, export_results, wsl_path, ROOT

    out=Path(directory)
    def progress(message):
        temp=out.parent/'progress.tmp'
        temp.write_text(json.dumps({'message':message},ensure_ascii=False),encoding='utf-8')
        temp.replace(out.parent/'progress.json')
    progress('正在标准化视频并跟踪舞者…')
    start=time.perf_counter()
    out,timing=prepare_video(video,out,tracking_mode='single',start_seconds=float(start_seconds))
    meta=json.loads((out/'tracking.json').read_text(encoding='utf-8'))
    accepted=sum(f['target_bbox_xyxy'] is not None for f in meta['frames'])
    if not accepted:
        raise ValueError('未找到可靠的身体线索。请使用躯干及至少部分下肢可见的视频；局部脚踝出画无需手动设置开始时间。')
    progress(f'正在加载 SAM3D 并重建 {accepted} 帧动作，请稍候…')
    jobs=out/'worker_jobs.json'
    jobs.write_text(json.dumps([{'source':wsl_path(out),'output':wsl_path(out),'batch_size':4}]),encoding='utf-8')
    subprocess.run(['wsl','-d',os.environ.get('SAM3D_WSL_DISTRO','Ubuntu-20.04'),'--',
        os.environ.get('SAM3D_WSL_PYTHON','/home/yifan/miniconda3/envs/body4d/bin/python'),
        '-B',wsl_path(ROOT/'sam3d_worker.py'),'--jobs',wsl_path(jobs)],check=True)
    progress('正在整理动作数据和人体回放…')
    export_results(out,out,preview=False)
    timing.update(total_wall_s=time.perf_counter()-start,tracking_mode='single',start_seconds=float(start_seconds))
    (out/'execution.json').write_text(json.dumps(timing,indent=2),encoding='utf-8')
    for name in ('normalized.mp4','stage4_motion.json'):
        if not (out/name).is_file():
            raise FileNotFoundError('Missing '+name)


if __name__=='__main__':
    try:
        run(*sys.argv[1:])
    except Exception as exc:
        (Path(sys.argv[2]).parent/'failure.json').write_text(json.dumps({'message':str(exc)},ensure_ascii=False),encoding='utf-8')
        raise
