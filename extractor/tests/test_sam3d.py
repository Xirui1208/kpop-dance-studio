import unittest
import numpy as np
from motion_extractor.sam3d import map70


class SamMappingTests(unittest.TestCase):
    def test_anatomical_mapping_independent_of_screen_position(self):
        x=np.random.default_rng(7).normal(size=(3,70,3))
        result=map70(x)
        np.testing.assert_array_equal(result[:,13],x[:,62])
        np.testing.assert_array_equal(result[:,16],x[:,41])
        np.testing.assert_array_equal(result[:,2],x[:,12])
        np.testing.assert_array_equal(result[:,5],x[:,11])
        np.testing.assert_allclose(result[:,0],(x[:,9]+x[:,10])/2)
        # A rigid motion must commute with the landmark mapping.
        from scipy.spatial.transform import Rotation
        r=Rotation.from_euler('xyz',[10,30,80],degrees=True).as_matrix()
        np.testing.assert_allclose(map70(x@r.T+10),result@r.T+10)

    def test_sample_rotations_and_missing_data(self):
        from pathlib import Path
        import json
        path=Path(__file__).resolve().parents[1]/'output/example_sam3d_optimized'
        if not (path/'motion_arrays.npz').exists(): self.skipTest('No sample output')
        with np.load(path/'motion_arrays.npz') as data:
            valid=data['valid'][:,0]
            r=data['mhr127_native_global_rotations'][valid]
            np.testing.assert_allclose(r@r.swapaxes(-1,-2),np.broadcast_to(np.eye(3),r.shape),atol=2e-5)
            np.testing.assert_allclose(np.linalg.det(r),1,atol=2e-5)
            np.testing.assert_allclose(data['xyz'][valid,0],0,atol=1e-7)
        meta=json.loads((path/'motion_data.json').read_text(encoding='utf-8'))
        for frame,ok in zip(meta['frames'],valid):
            self.assertEqual(frame['valid'],bool(ok))
            if not ok: self.assertIsNone(frame['joints_3d'])


if __name__=='__main__': unittest.main()
