import tempfile
import unittest
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation
from motion_extractor.geometry import *
from motion_extractor.backends import CenterTracker
from motion_extractor.media import normalize,probe,run

class GeometryTests(unittest.TestCase):
    def test_anatomical_sides_are_not_screen_order(self):
        x=np.zeros((2,17,2)); c=np.ones((2,17))
        x[:,9]=[99,10]; x[:,10]=[11,50]  # left/right wrist, arbitrary image order
        y,_=coco_to_h36m(x,c)
        np.testing.assert_array_equal(y[:,13],x[:,9])
        np.testing.assert_array_equal(y[:,16],x[:,10])
        np.testing.assert_array_equal(y[:,1],x[:,12])

    def test_tracking_does_not_switch_when_other_person_moves_to_center(self):
        t=CenterTracker()
        self.assertEqual(t.select([[10,0,30,100],[40,0,60,100],[70,0,90,100]],100,100),1)
        self.assertEqual(t.select([[45,0,65,100],[41,0,61,100]],100,100),1)
        self.assertIsNone(t.select([[0,0,20,100]],100,100))
        for _ in range(16): t.select([],100,100)
        self.assertIsNone(t.select([[40,0,60,100]],100,100))

    def test_short_gaps_only(self):
        x=np.arange(10.)[:,None,None]*np.ones((1,1,3)); v=np.ones((10,1),bool)
        v[2]=False; v[5:9]=False
        y,good,filled=fill_short_gaps(x,v,2)
        self.assertTrue(good[2,0]); self.assertFalse(good[6,0]); self.assertEqual(filled.sum(),1)
        np.testing.assert_allclose(y[2],x[2])

    def test_stationary_noise_reduction(self):
        x=np.random.default_rng(42).normal(0,.01,(300,17,3)); v=np.ones((300,17),bool)
        y=one_euro(x,v,30)
        self.assertLess(y[30:].std(),x[30:].std()*.7)

    def test_bone_rotation_forward_kinematics(self):
        x=np.zeros((4,17,3)); r=Rotation.from_euler('xyz',[25,40,10],degrees=True)
        for j,p in enumerate(PARENTS):
            if p>=0: x[:,j]=x[:,p]+r.apply(REST[j]*.2)
        v=np.ones((4,17),bool)
        y,lengths,v=constrain_bones(x,v)
        q,error=bone_rotations(y,v,lengths)
        self.assertLess(error,1e-6)
        np.testing.assert_allclose(np.linalg.norm(q,axis=-1),1,atol=1e-6)

class VideoTests(unittest.TestCase):
    def test_variable_frame_rate(self):
        from motion_extractor.media import frame_pts
        with tempfile.TemporaryDirectory() as d:
            d=Path(d); src=d/'vfr.mp4'; dest=d/'normal.mp4'
            run(['ffmpeg','-y','-v','error','-f','lavfi','-i','testsrc2=size=160x240:rate=30',
                '-t','1','-vf',"select='if(lt(n,15),1,not(mod(n,3)))'",'-fps_mode','vfr','-c:v','libx264',src])
            self.assertGreater(len(np.unique(np.round(np.diff(frame_pts(src)),3))),1)
            normalize(src,dest)
            np.testing.assert_allclose(np.diff(frame_pts(dest)),1/30,atol=2e-6)

    def test_blank_video_returns_explicit_error(self):
        # Legacy RTMPose/MAG integration coverage needs separately supplied assets.
        from motion_extractor.backends import ROOT
        if (not any((ROOT/'models/detector').rglob('*.onnx')) or
                not any((ROOT/'models/pose').rglob('*.onnx')) or
                not (ROOT/'models/motionagformer-xs-dml-fixed.onnx').is_file()):
            self.skipTest('Legacy integration weights are not included in the Git source download')
        from motion_extractor.pipeline import extract_motion
        with tempfile.TemporaryDirectory() as d:
            d=Path(d); src=d/'blank.mp4'
            run(['ffmpeg','-y','-v','error','-f','lavfi','-i','color=black:size=160x240:rate=30',
                 '-t','0.1','-c:v','libx264',src])
            with self.assertRaisesRegex(RuntimeError,'No reliable center-person'):
                extract_motion(src,d/'result',device='cpu',preview=False)

    def test_orientation_fps_and_unicode_paths(self):
        with tempfile.TemporaryDirectory() as d:
            d=Path(d)
            for size,fps in [('160x240',15),('240x160',60),('160x240','30000/1001')]:
                src=d/'中文 sample.mp4'; dest=d/'normal.mp4'
                run(['ffmpeg','-y','-v','error','-f','lavfi','-i',f'testsrc2=size={size}:rate={fps}',
                     '-t','0.4','-c:v','libx264',src])
                _,info,_=normalize(src,dest)
                v=info['streams'][0]
                self.assertEqual(f'{v["width"]}x{v["height"]}',size)
                self.assertEqual(v['avg_frame_rate'],'30/1')
            rotated=d/'rotated.mp4'
            run(['ffmpeg','-y','-v','error','-display_rotation','90','-i',src,'-c','copy',rotated])
            _,info,_=normalize(rotated,dest)
            self.assertEqual((info['streams'][0]['width'],info['streams'][0]['height']),(240,160))

if __name__=='__main__': unittest.main()
