"""Check the shipped server in default mode. No recordings or ML services needed."""
import http.client
import json
from pathlib import Path
import sys
import threading
import unittest
import tempfile
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'server'))
import motion_server as server
import coach


class LocalServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd=server.make_server(0)
        cls.thread=threading.Thread(target=cls.httpd.serve_forever,daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.thread.join()
        cls.httpd.server_close()
        cls.httpd.jobs.close()

    def request(self,path,method='GET',headers=None):
        conn=http.client.HTTPConnection('127.0.0.1',self.httpd.server_port,timeout=5)
        try:
            conn.request(method,path,headers=headers or {})
            response=conn.getresponse()
            return response.status,response.headers,response.read()
        finally:
            conn.close()

    def test_local_only(self):
        status,_,body=self.request('/api/health')
        self.assertEqual(status,200)
        info=json.loads(body)
        self.assertEqual(info['mode'],'browser')
        self.assertFalse(info['motion_jobs'])
        self.assertIsNone(info['coach_model'])
        self.assertEqual(self.request('/api/tasks','POST')[0],404)
        for path in ('/api/motion-jobs','/api/coach'):
            self.assertEqual(self.request(path,'POST')[0],503)
        self.assertFalse(self.httpd.jobs.items)

    def test_pages_opt_in(self):
        headers={'Origin':server.PAGES_ORIGIN}
        self.assertEqual(self.request('/api/motion-jobs','OPTIONS',headers)[0],403)
        self.assertNotIn('Access-Control-Allow-Origin',self.request('/api/health','GET',headers)[1])
        self.assertIsInstance(json.loads(self.request('/docs/sam3d.json')[2])['service'],str)
        original=self.httpd
        self.httpd=server.make_server(0, mode='sam3d', allow_pages=True)
        thread=threading.Thread(target=self.httpd.serve_forever,daemon=True)
        thread.start()
        try:
            status,reply,_=self.request('/api/motion-jobs','OPTIONS',headers)
            self.assertEqual(status,204)
            self.assertEqual(reply['Access-Control-Allow-Origin'],server.PAGES_ORIGIN)
            self.assertEqual(self.request('/api/motion-jobs','POST',headers)[0],413)
            self.assertEqual(self.request('/api/motion-jobs','POST',{'Origin':'https://other.example'})[0],403)
            for path in ('/api/health','/api/motion-jobs/unknown'):
                self.assertEqual(self.request(path,'GET',headers)[1]['Access-Control-Allow-Origin'],server.PAGES_ORIGIN)
            for path in ('/api/coach','/index.html'):
                self.assertNotIn('Access-Control-Allow-Origin',self.request(path,'GET',headers)[1])
            self.assertFalse(self.httpd.jobs.items)
        finally:
            self.httpd.shutdown()
            thread.join()
            self.httpd.server_close()
            self.httpd.jobs.close()
            self.httpd=original

    def test_modules(self):
        self.assertEqual(self.request('/')[0],200)
        for path in server.STATIC:
            self.assertTrue((ROOT/path).is_file(),path)
        for ext,mime in [('.mjs','text/javascript'),('.wasm','application/wasm'),('.task','application/octet-stream')]:
            path=next(p for p in server.STATIC if p.endswith(ext))
            status,headers,body=self.request('/'+path,headers={'Range':'bytes=0-12'})
            self.assertEqual((status,len(body)),(206,13))
            self.assertEqual(headers['Content-Type'],mime)
            self.assertEqual(body,(ROOT/path).read_bytes()[:13])

    def test_extractor_errors(self):
        with self.assertRaises(ValueError):
            server.video_part('text/plain',b'')
        with self.assertRaises(ValueError):
            coach.advise('',{'image':'','measurement':'invalid'})
        with self.assertRaises(ValueError):
            coach.check_model('cloud')
        self.assertEqual(self.request('/server/worker.py')[0],404)

class SavedJobs(unittest.TestCase):
    def test_options_and_video_parse_together(self):
        body=(b'--abc\r\nContent-Disposition: form-data; name="start_seconds"\r\n\r\n7.0\r\n'
              b'--abc\r\nContent-Disposition: form-data; name="video"; filename="dance.mp4"\r\n'
              b'Content-Type: video/mp4\r\n\r\nvideo-bytes\r\n--abc--\r\n')
        self.assertEqual(server.upload_parts('multipart/form-data; boundary=abc',body),('.mp4',b'video-bytes',7.,'dance.mp4'))
        with self.assertRaises(ValueError):
            server.upload_parts('multipart/form-data; boundary=abc',body.replace(b'7.0',b'nan'))

    def test_cached_jobs_include_start_and_survive_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            jobs=server.Jobs('sam3d',storage=folder)
            with patch.object(jobs.pool,'submit'):
                first=jobs.create('.mp4',b'video',0.,'a.mp4')
                self.assertEqual(first,jobs.create('.mp4',b'video',0.,'a.mp4'))
                different=jobs.create('.mp4',b'video',7.,'a.mp4')
                self.assertNotEqual(first,different)
            jobs.items[first].update(status='succeeded',result={'valid_frame_count':3})
            jobs.save(first);jobs.close()
            reopened=server.Jobs('sam3d',storage=folder)
            self.assertEqual(reopened.get(first)['status'],'succeeded')
            self.assertEqual(reopened.get(different)['error']['code'],'INTERRUPTED')
            reopened.cleanup();self.assertEqual(len(reopened.listing()),2)
            reopened.close()
            self.assertTrue((Path(folder)/first/'job.json').exists())

if __name__=='__main__':
    unittest.main()
