"""Run only from the local server, using member 1's original Python environment."""
import sys
from pathlib import Path


def run(video, directory):
    # The parent sets cwd to the original project root for vendor/WSL relative paths.
    sys.path.insert(0,str(Path.cwd()))
    from motion_extractor.sam3d import extract_motion

    out=Path(directory)
    extract_motion(str(video),output_dir=out,preview=False,inference_batch_size=4)
    for name in ('normalized.mp4','stage4_motion.json'):
        if not (out/name).is_file():
            raise FileNotFoundError('Missing '+name)


if __name__=='__main__':
    run(*sys.argv[1:])
