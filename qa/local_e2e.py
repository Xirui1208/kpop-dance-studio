"""Submit a real short clip to the local GPU service; check final files without mocks."""
import http.client
import json
from pathlib import Path
import sys
import time
import uuid

ROOT=Path(__file__).resolve().parents[1]
DATA=ROOT/'local-data'
info=json.loads((DATA/'service.json').read_text(encoding='utf-8'))
def request(method,path,body=None,headers=None):
    connection=http.client.HTTPConnection('127.0.0.1',info['port'],timeout=30)
    try:
        connection.request(method,path,body,headers or {})
        response=connection.getresponse();content=response.read()
        return response.status,dict(response.headers),content
    finally: connection.close()

if sys.argv[1:] == ['--submit']:
    boundary='kpop'+uuid.uuid4().hex
    body=(f'--{boundary}\r\nContent-Disposition: form-data; name="start_seconds"\r\n\r\n0.5\r\n--{boundary}\r\nContent-Disposition: form-data; name="video"; filename="local-e2e.mp4"\r\nContent-Type: video/mp4\r\n\r\n'.encode()+(DATA/'e2e-input.mp4').read_bytes()+f'\r\n--{boundary}--\r\n'.encode())
    status,_,raw=request('POST','/api/motion-jobs',body,{'Content-Type':'multipart/form-data; boundary='+boundary})
    assert status==202,raw
    (DATA/'e2e-job.json').write_bytes(raw);print(raw.decode(),flush=True)
else:
    job=json.loads((DATA/'e2e-job.json').read_text())
    status,_,raw=request('GET','/api/motion-jobs/'+job['job_id']);assert status==200
    job=json.loads(raw);print(json.dumps(job,ensure_ascii=True),flush=True)
    if job['status']=='succeeded':
        result=job['result'];status,_,raw=request('GET',result['motion_url']);assert status==200
        data=json.loads(raw);assert len(data['frames'])==90
        assert all(f['valid'] is False and f['joints_3d']=={} for f in data['frames'][:15])
        assert any(f['valid'] for f in data['frames'][15:])
        assert result['valid_frame_count']==sum(f['valid'] for f in data['frames'])
        status,headers,raw=request('GET',result['normalized_video_url'],headers={'Range':'bytes=0-31'})
        assert status==206 and len(raw)==32
        report={'job_id':job['job_id'],'frame_count':90,'valid_frames':result['valid_frame_count'],
            'start_seconds':.5,'real_gpu_upload':True,'null_intro_preserved':True,'video_range_206':True}
        (DATA/'e2e-validation.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
        print('E2E PASSED',report)
