# MediaPipe Pose Landmarker

This directory contains the browser runtime and the pose estimation model used by the local analyzer. The runtime and model are served from this directory without a CDN.

- Google MediaPipe Tasks Vision 0.10.14, [npm distribution](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.14.tgz), Apache-2.0 per package metadata. Bundled files are the unmodified vision_bundle.mjs and wasm directory. Original tarball SHA-256 is 3122ba7a70d414ffbb3a1bd194c370594a1bf1c90e467c375a5b8bd25be2c004.
- Google [Pose Landmarker Lite, float16, version 1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task), unmodified. SHA-256 is 59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a.
- [MediaPipe project](https://github.com/google-ai-edge/mediapipe), [Pose Landmarker documentation](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker), [Apache License 2.0](LICENSE.txt).

The avatar renderer and its licenses are documented separately in stage4/.
