import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { LayoutMode } from '../types/motion';
import type { Pose } from '../motion'
type DancerRole='reference'|'user'
export type AvatarStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'failed';

interface AvatarMaterial {
  material: THREE.Material;
  color: THREE.Color | null;
  opacity: number;
  depthWrite: boolean;
}

const CYAN = new THREE.Color('#22d3ee');

function getSceneMaterials(scene: THREE.Object3D): Set<THREE.Material> {
  const materials = new Set<THREE.Material>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
    else materials.add(object.material);
  });
  return materials;
}

function disposeGltf(gltf: GLTF): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const skeletons = new Set<THREE.Skeleton>();
  for (const scene of new Set([...gltf.scenes, gltf.scene])) {
    scene.removeFromParent();
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      geometries.add(object.geometry);
      if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
    });
    for (const material of getSceneMaterials(scene)) materials.add(material);
  }

  const textures = new Set<THREE.Texture>();
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture) textures.add(value);
    }
    material.dispose();
  }
  const bitmaps = new Set<ImageBitmap>();
  for (const texture of textures) {
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) bitmaps.add(texture.image);
    texture.dispose();
  }
  for (const bitmap of bitmaps) bitmap.close();
  for (const geometry of geometries) geometry.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
}

export class AnimatedAvatar {
  readonly root = new THREE.Group();
  status: AvatarStatus = 'idle';

  private request: AbortController | null = null;
  private source: string | null | undefined;
  private gltf: GLTF | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private action: THREE.AnimationAction | null = null;
  private pelvis: THREE.Object3D | null = null;
  private materials: AvatarMaterial[] = [];
  private readonly pelvisPosition = new THREE.Vector3();
  private layout: LayoutMode = 'side-by-side';

  constructor(private readonly role: DancerRole, private readonly changed: () => void) {
    this.root.name = `${role} animated avatar`;
    this.root.visible = false;
  }

  setSource(url: string | null | undefined): void {
    if (this.source === url) return;
    this.source = url;
    this.unload();
    if (url === undefined) this.setStatus('idle');
    else if (!url) this.setStatus('missing');
    else {
      const request = new AbortController();
      this.request = request;
      this.setStatus('loading');
      void this.load(url, request);
    }
  }

  setLayout(layout: LayoutMode): void {
    this.layout = layout;
    if (this.role !== 'reference') return;
    const ghost = layout === 'overlay';
    for (const authored of this.materials) {
      const { material } = authored;
      if (!material.transparent) {
        material.transparent = true;
        material.needsUpdate = true;
      }
      material.opacity = authored.opacity * (ghost ? 0.42 : 0.88);
      material.depthWrite = !ghost && authored.depthWrite;
      if (authored.color && 'color' in material && material.color instanceof THREE.Color) {
        material.color.copy(authored.color).lerp(CYAN, ghost ? 0.83 : 0.53);
      }
    }
  }

  update(time: number, pose: Pose, scale: number): void {
    if (!this.mixer || !this.action) return;
    this.action.paused = false;
    this.action.enabled = true;
    this.mixer.setTime(THREE.MathUtils.clamp(time, 0, this.action.getClip().duration));
    const x = 0;
    const z = 0;
    this.root.position.set(0, 0, 0);
    this.root.scale.setScalar(scale);
    if (this.pelvis) {
      this.pelvis.getWorldPosition(this.pelvisPosition);
      this.root.worldToLocal(this.pelvisPosition).multiplyScalar(scale);
      const dataHips = pose.hips;
      const targetX = this.layout === 'overlay' ? 0 : x + (dataHips?.x ?? 0);
      const targetZ = this.layout === 'overlay' ? 0 : dataHips?.z ?? 0;
      const y = dataHips ? dataHips.y - this.pelvisPosition.y : 0;
      this.root.position.set(targetX - this.pelvisPosition.x, y, targetZ - this.pelvisPosition.z);
    } else {
      this.root.position.set(x, 0, z);
    }
  }

  dispose(): void {
    this.unload();
    this.root.removeFromParent();
  }

  private async load(url: string, request: AbortController): Promise<void> {
    let gltf: GLTF | undefined;
    try {
      const absoluteUrl = new URL(url,document.baseURI).href;
      const response = await fetch(absoluteUrl, { signal: request.signal });
      if (!response.ok) throw new Error(`Avatar download returned HTTP ${response.status}`);
      const data = await response.arrayBuffer();
      if (request.signal.aborted) return;
      const base = THREE.LoaderUtils.extractUrlBase(response.url || absoluteUrl);
      gltf = await new GLTFLoader().parseAsync(data, base);
      if (request.signal.aborted) {
        disposeGltf(gltf);
        return;
      }

      const clip = gltf.animations.find((animation) => animation.duration > 0 && animation.tracks.length > 0);
      if (!clip) throw new Error('The avatar has no playable animation');
      let hasMesh = false;
      gltf.scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          hasMesh = true;
          object.castShadow = true;
          object.receiveShadow = false;
          if (this.role === 'reference') object.renderOrder = 2;
        }
        const cleanName = object.name.replaceAll(/[^a-z]/gi, '').toLowerCase();
        if (!this.pelvis && (cleanName==='spine05' || object.name==='spine05' || cleanName.endsWith('hips') || cleanName.endsWith('pelvis'))) this.pelvis = object;
      });
      if (!hasMesh) throw new Error('The avatar has no mesh');

      this.gltf = gltf;
      this.materials = Array.from(getSceneMaterials(gltf.scene), (material) => ({
        material,
        color: 'color' in material && material.color instanceof THREE.Color ? material.color.clone() : null,
        opacity: material.opacity,
        depthWrite: material.depthWrite,
      }));
      this.mixer = new THREE.AnimationMixer(gltf.scene);
      this.action = this.mixer.clipAction(clip);
      this.action.setLoop(THREE.LoopOnce, 1);
      this.action.clampWhenFinished = true;
      this.action.play();
      this.root.add(gltf.scene);
      this.setLayout(this.layout);
      this.root.visible = true;
      this.setStatus('ready');
    } catch {
      if (gltf && this.gltf !== gltf) disposeGltf(gltf);
      if (!request.signal.aborted) {
        this.unload();
        this.setStatus('failed');
      }
    }
  }

  private unload(): void {
    this.request?.abort();
    this.request = null;
    this.root.visible = false;
    if (this.gltf) {
      this.mixer?.stopAllAction();
      this.mixer?.uncacheRoot(this.gltf.scene);
      disposeGltf(this.gltf);
    }
    this.gltf = null;
    this.mixer = null;
    this.action = null;
    this.pelvis = null;
    this.materials = [];
  }

  private setStatus(status: AvatarStatus): void {
    this.status = status;
    this.changed();
  }
}
