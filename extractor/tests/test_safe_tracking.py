import unittest
import numpy as np
from motion_extractor.safe_tracking import SafeTracker, SinglePersonTracker, GateConfig, extract_guarded


class SafeTrackingTests(unittest.TestCase):
    def setUp(self):
        self.frame=np.zeros((300,300,3),np.uint8)
        self.box=np.array([100.,20.,200.,280.])
        self.frame[20:280,100:200]=[40,120,60]
        self.tracker=SafeTracker()

    def pose(self,box):
        x,y,r,b=box; w=r-x;h=b-y
        xy=np.tile([x+w/2,y+h/2],(17,1))
        xy[[5,6]]=[[x+w*.3,y+h*.2],[x+w*.7,y+h*.2]]
        xy[[11,12]]=[[x+w*.4,y+h*.55],[x+w*.6,y+h*.55]]
        xy[[13,14],1]=y+h*.75;xy[[15,16],1]=y+h*.95
        return xy,np.full(17,.95)

    def lock(self):
        for _ in range(3): box,quality=self.tracker.select(self.frame,[self.box],self.pose)
        self.assertIsNotNone(box)

    def test_high_pose_score_does_not_override_wrong_identity(self):
        self.lock(); anchor=self.tracker.anchor.copy()
        stranger=self.frame.copy();stranger[20:280,100:200]=[220,20,210]
        box,q=self.tracker.select(stranger,[self.box],self.pose)
        self.assertIsNone(box);self.assertEqual(q['reason'],'appearance_mismatch')
        np.testing.assert_array_equal(self.tracker.anchor,anchor)

    def test_rejected_pose_never_updates_trusted_state(self):
        self.lock();previous=self.tracker.box.copy()
        def hidden(box):
            xy,score=self.pose(box);score[11]=.05;return xy,score
        box,q=self.tracker.select(self.frame,[self.box+[1,0,1,0]],hidden)
        self.assertIsNone(box);self.assertEqual(q['reason'],'torso_unreliable')
        np.testing.assert_array_equal(previous,self.tracker.box)

    def test_recovery_requires_three_good_frames(self):
        self.lock();self.tracker.select(self.frame,[],self.pose)
        for _ in range(2):
            box,q=self.tracker.select(self.frame,[self.box],self.pose)
            self.assertIsNone(box);self.assertEqual(q['reason'],'confirming_identity')
        self.assertIsNotNone(self.tracker.select(self.frame,[self.box],self.pose)[0])

    def test_long_loss_requires_five_original_identity_confirmations(self):
        self.lock()
        for _ in range(16): self.tracker.select(self.frame,[],self.pose)
        stranger=self.frame.copy();stranger[20:280,100:200]=[220,20,210]
        box,q=self.tracker.select(stranger,[self.box],self.pose)
        self.assertIsNone(box);self.assertEqual(q['reason'],'reacquisition_unconfirmed')
        self.assertEqual(q['status'],'searching')
        for _ in range(4):
            box,q=self.tracker.select(self.frame,[self.box],self.pose)
            self.assertIsNone(box);self.assertEqual(q['reason'],'confirming_identity')
        self.assertIsNotNone(self.tracker.select(self.frame,[self.box],self.pose)[0])

    def test_ambiguous_same_appearance_is_null(self):
        self.lock()
        box,q=self.tracker.select(self.frame,[self.box,self.box+[2,0,2,0]],self.pose)
        self.assertIsNone(box);self.assertEqual(q['reason'],'ambiguous_identity')

    def test_offscreen_leg_is_null_despite_high_score(self):
        self.lock()
        def truncated(box):
            xy,score=self.pose(box);xy[15,1]=400;return xy,score
        box,q=self.tracker.select(self.frame,[self.box],truncated)
        self.assertIsNone(box);self.assertEqual(q['reason'],'legs_occluded_or_truncated')

    def test_all_rejected_export_is_valid_null_sequence(self):
        import tempfile,json
        from pathlib import Path
        from motion_extractor.sam3d import export_results
        with tempfile.TemporaryDirectory() as directory:
            out=Path(directory)
            frames=[{'index':i,'timestamp_s':i/30,'target_bbox_xyxy':None,
                'tracking_quality':{'status':'lost','reason':'no_detection','metrics':{}}} for i in range(3)]
            (out/'tracking.json').write_text(json.dumps({'frames':frames,'frame_count':3,
                'width':300,'height':300,'fps':30}))
            result=export_results(out,out,preview=False)
            data=json.loads(result.read_text())
            self.assertEqual(data['quality_report']['predicted_frames'],0)
            for frame in data['frames']:
                for name in ['joints_3d','joints_2d_px','mhr_global_rotations_native','mhr_model_params']:
                    self.assertIsNone(frame[name])

class SinglePersonTrackingTests(unittest.TestCase):
    pose=SafeTrackingTests.pose
    lock=SafeTrackingTests.lock

    def setUp(self):
        SafeTrackingTests.setUp(self)
        self.tracker=SinglePersonTracker(config=GateConfig(mode='single'))

    def test_color_change_and_multiple_candidates_do_not_gate_identity(self):
        self.lock()
        stranger=self.frame.copy();stranger[:]=[220,20,210]
        box,q=self.tracker.select(stranger,[self.box,self.box+[2,0,2,0]],self.pose)
        self.assertIsNotNone(box);self.assertFalse(q['metrics']['identity_check'])

    def test_bbox_scale_changes_are_allowed(self):
        self.lock()
        self.assertIsNotNone(self.tracker.select(self.frame,[[20,20,280,280]],lambda _:self.pose(self.box))[0])

    def test_clipped_ankles_are_inferred_without_repeated_confirmation(self):
        def cropped(box):
            xy,score=self.pose(box);xy[[15,16],1]=300;return xy,score
        for i in range(8):
            box,q=self.tracker.select(self.frame,[self.box],cropped)
            if i<2:self.assertIsNone(box)
            else:
                self.assertIsNotNone(box);self.assertEqual(q['status'],'partial')
                self.assertEqual(q['metrics']['inferred_joints'],['left_ankle','right_ankle'])

    def test_intro_never_initializes_and_full_body_acquires_automatically(self):
        def closeup(box):
            xy,score=self.pose(box);score[11:]=.05;return xy,score
        for _ in range(40):self.assertIsNone(self.tracker.select(self.frame,[self.box],closeup)[0])
        self.assertIsNone(self.tracker.box)
        self.lock()

    def test_entire_lower_body_missing_is_null(self):
        self.lock()
        def closeup(box):
            xy,score=self.pose(box);score[13:]=.05;return xy,score
        box,q=self.tracker.select(self.frame,[self.box],closeup)
        self.assertIsNone(box);self.assertEqual(q['reason'],'lower_body_unavailable')

    def test_closeup_edge_knees_do_not_initialize_body(self):
        def closeup(box):
            xy,score=self.pose(box);xy[[13,14],1]=299;score[[15,16]]=.1;return xy,score
        for _ in range(10):self.assertIsNone(self.tracker.select(self.frame,[self.box],closeup)[0])
        self.assertIsNone(self.tracker.box)

    def test_knees_near_border_with_visible_thighs_can_reconstruct_calves(self):
        def cropped(box):
            xy,score=self.pose(box);xy[[13,14],1]=285;score[[15,16]]=.1;return xy,score
        for _ in range(3):box,q=self.tracker.select(self.frame,[self.box],cropped)
        self.assertIsNotNone(box)
        self.assertTrue(all(j in q['metrics']['inferred_joints'] for j in ['left_knee','right_knee','left_ankle','right_ankle']))

    def test_one_hip_can_be_inferred_but_severe_torso_loss_is_null(self):
        self.lock()
        def partial(box):
            xy,score=self.pose(box);score[11]=.05;return xy,score
        box,q=self.tracker.select(self.frame,[self.box],partial)
        self.assertIsNotNone(box);self.assertIn('left_hip',q['metrics']['inferred_joints'])
        def severe(box):
            xy,score=self.pose(box);score[[5,6,11]]=.05;return xy,score
        self.assertIsNone(self.tracker.select(self.frame,[self.box],severe)[0])

    def test_long_absence_does_not_lock_and_needs_only_body_confirmation(self):
        self.lock()
        for _ in range(100):self.tracker.select(self.frame,[],self.pose)
        self.lock()

    def test_nonfinite_pose_is_null(self):
        def invalid(box):
            xy,score=self.pose(box);xy[5,0]=np.nan;return xy,score
        box,q=self.tracker.select(self.frame,[self.box],invalid)
        self.assertIsNone(box);self.assertEqual(q['reason'],'nonfinite_pose')


class SceneCutTests(unittest.TestCase):
    def test_single_mode_keeps_detecting_after_a_cut(self):
        from unittest.mock import Mock,patch
        first=np.zeros((300,300,3),np.uint8);second=np.full_like(first,255)
        cap=Mock();cap.read.side_effect=[(True,first)]*3+[(True,second)]*3+[(False,None)]
        backend=Mock();backend.det.return_value=np.array([[100.,20.,200.,280.]])
        fixture=SafeTrackingTests();fixture.setUp();xy,scores=fixture.pose(fixture.box)
        backend.pose.return_value=(np.array([xy]),np.array([scores]))
        with patch('motion_extractor.safe_tracking.cv2.VideoCapture',return_value=cap):
            frames,_=extract_guarded(backend,'unused',config=GateConfig(mode='single'))
        self.assertEqual(backend.det.call_count,6)
        self.assertIsNotNone(frames[2]['target_bbox_xyxy'])
        self.assertIsNotNone(frames[5]['target_bbox_xyxy'])
        self.assertNotIn('scene_cut',[f['tracking_quality']['reason'] for f in frames])

    def test_explicit_start_preserves_null_intro_without_initializing_identity(self):
        from unittest.mock import Mock,patch
        black=np.zeros((64,64,3),np.uint8);white=np.full_like(black,255)
        cap=Mock();cap.read.side_effect=[(True,black),(True,white),(True,white),(False,None)]
        backend=Mock();backend.det.return_value=[]
        with patch('motion_extractor.safe_tracking.cv2.VideoCapture',return_value=cap):
            frames,config=extract_guarded(backend,'unused',start_frame=2)
        self.assertEqual(backend.det.call_count,1)
        self.assertEqual([f['index'] for f in frames],[0,1,2])
        self.assertEqual([f['timestamp_s'] for f in frames],[0,1/30,2/30])
        self.assertEqual([f['tracking_quality']['reason'] for f in frames],['before_selected_start','before_selected_start','no_detection'])
        self.assertEqual(config['start_frame'],2)

    def test_abrupt_cut_does_not_select_new_identity(self):
        from unittest.mock import Mock,patch
        black=np.zeros((64,64,3),np.uint8);white=np.full_like(black,255)
        cap=Mock();cap.read.side_effect=[(True,black),(True,white),(True,white),(False,None)]
        backend=Mock();backend.det.return_value=[]
        with patch('motion_extractor.safe_tracking.cv2.VideoCapture',return_value=cap):
            frames,_=extract_guarded(backend,'unused')
        self.assertEqual(backend.det.call_count,1)
        self.assertEqual([f['tracking_quality']['reason'] for f in frames],['no_detection','scene_cut','scene_cut'])
        self.assertTrue(all(f['target_bbox_xyxy'] is None for f in frames))
        cap.release.assert_called_once()


if __name__=='__main__': unittest.main()
