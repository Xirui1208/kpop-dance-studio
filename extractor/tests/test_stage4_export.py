import json
import tempfile
import unittest
from pathlib import Path
import numpy as np
from motion_extractor.stage4 import export_stage4


class Stage4ExportTests(unittest.TestCase):
    def test_mapping_translation_and_null_timeline(self):
        with tempfile.TemporaryDirectory() as folder:
            out=Path(folder);p=np.zeros((2,70,3))
            p[:,5]=[.3,-.6,0];p[:,6]=[-.3,-.6,0];p[:,9]=[.1,0,0];p[:,10]=[-.1,0,0]
            p[:,62]=[.5,-.4,0];p[:,41]=[-.5,-.4,0];p[:,15:21,1]=.8
            t=np.array([[0,0,3],[.1,-.2,3]])
            np.savez(out/'predictions.npz',indices=[0,2],pred_keypoints_3d=p,pred_cam_t=t)
            frames=[{'index':i,'timestamp_s':i/30,'valid':i!=1} for i in range(3)]
            from motion_extractor.safe_tracking import COCO_NAMES
            evidence={name:'supported_2d' for name in COCO_NAMES};evidence['left_ankle']='inferred'
            frames[0]['tracking_quality']={'metrics':{'keypoint_evidence':evidence}}
            frames[2]['tracking_quality']={'metrics':{'keypoint_evidence':{name:'supported_2d' for name in COCO_NAMES}}}
            src=out/'motion_data.json';src.write_text(json.dumps({'backend':'sam3d-body','fps':30,'frames':frames}))
            data=json.loads(export_stage4(src).read_text(encoding='utf-8'));a,gap,b=data['frames']
            self.assertEqual(gap['joints_3d'],{});self.assertFalse(gap['valid'])
            self.assertEqual([f['timestamp'] for f in data['frames']],[0,1/30,2/30])
            self.assertGreater(a['joints_3d']['left_wrist'][0],a['joints_3d']['right_wrist'][0])
            np.testing.assert_allclose(np.array(b['joints_3d']['hips'])-a['joints_3d']['hips'],[.1,.2,0],atol=1e-7)
            self.assertNotIn('bone_quaternions',a);self.assertNotIn('is_mirrored',data)
            self.assertFalse(data['metadata']['coordinates']['world_calibrated'])
            self.assertEqual(a['joint_evidence']['left_ankle'],'inferred')
            self.assertIn('left_foot',a['inferred_joints'])
            self.assertEqual(a['joint_evidence']['right_ankle'],'supported_2d')
            self.assertEqual(data['metadata']['coordinates']['calibration_frame_indices'],[2])
            self.assertNotIn('inferred_joints',gap)

if __name__=='__main__':unittest.main()
