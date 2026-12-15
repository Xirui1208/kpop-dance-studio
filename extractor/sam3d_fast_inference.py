"""Body-only adapter preserving upstream math without per-frame cache purge/mesh transfer."""
import numpy as np
import torch
from sam_3d_body.data.utils.prepare_batch import prepare_batch
from sam_3d_body.utils import recursive_to

@torch.no_grad()
def predict_body(estimator, rgb, box):
    return predict_body_batch(estimator,[rgb],[box])[0]

@torch.no_grad()
def predict_body_batch(estimator, images, boxes):
    samples=[prepare_batch(rgb,estimator.transform,np.asarray([box],np.float32)) for rgb,box in zip(images,boxes)]
    batch={k:torch.cat([s[k] for s in samples],dim=0) if torch.is_tensor(samples[0][k])
           else sum([s[k] for s in samples],[]) for k in samples[0]}
    batch=recursive_to(batch,'cuda')
    estimator.model._initialize_batch(batch)
    result=estimator.model.run_inference(images[0],batch,inference_type='body',
        transform_hand=estimator.transform_hand,thresh_wrist_angle=estimator.thresh_wrist_angle)['mhr']
    fields={'pred_keypoints_3d':'pred_keypoints_3d','pred_keypoints_2d':'pred_keypoints_2d',
        'pred_joint_coords':'pred_joint_coords','pred_global_rots':'joint_global_rots',
        'mhr_model_params':'mhr_model_params','pred_cam_t':'pred_cam_t','focal_length':'focal_length',
        'shape_params':'shape','scale_params':'scale'}
    # MHR still computes the mesh; skip only its device transfer and storage.
    arrays={name:result[key].detach().cpu().numpy().copy() for name,key in fields.items()}
    return [{name:value[i] for name,value in arrays.items()} for i in range(len(images))]
