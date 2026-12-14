export type CoreJointName =
  | 'hips'
  | 'spine'
  | 'neck'
  | 'head'
  | 'left_shoulder'
  | 'left_elbow'
  | 'left_wrist'
  | 'right_shoulder'
  | 'right_elbow'
  | 'right_wrist'
  | 'left_hip'
  | 'left_knee'
  | 'left_ankle'
  | 'left_foot'
  | 'right_hip'
  | 'right_knee'
  | 'right_ankle'
  | 'right_foot'

export const CORE_JOINT_NAMES = [
  'hips', 'spine', 'neck', 'head',
  'left_shoulder', 'left_elbow', 'left_wrist',
  'right_shoulder', 'right_elbow', 'right_wrist',
  'left_hip', 'left_knee', 'left_ankle', 'left_foot',
  'right_hip', 'right_knee', 'right_ankle', 'right_foot',
] as const satisfies readonly CoreJointName[]

export interface BoneSegmentDef {
  name: string
  parent: CoreJointName
  child: CoreJointName
  radiusTop: number
  radiusBottom: number
  region: 'torso' | 'head' | 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg'
}

export const BONE_SEGMENTS: BoneSegmentDef[] = [
  { name: 'lower_spine', parent: 'hips', child: 'spine', radiusTop: 0.09, radiusBottom: 0.10, region: 'torso' },
  { name: 'upper_spine', parent: 'spine', child: 'neck', radiusTop: 0.11, radiusBottom: 0.09, region: 'torso' },
  { name: 'neck_head', parent: 'neck', child: 'head', radiusTop: 0.045, radiusBottom: 0.045, region: 'head' },

  { name: 'left_clavicle', parent: 'neck', child: 'left_shoulder', radiusTop: 0.04, radiusBottom: 0.045, region: 'left_arm' },
  { name: 'left_upper_arm', parent: 'left_shoulder', child: 'left_elbow', radiusTop: 0.048, radiusBottom: 0.040, region: 'left_arm' },
  { name: 'left_forearm', parent: 'left_elbow', child: 'left_wrist', radiusTop: 0.038, radiusBottom: 0.030, region: 'left_arm' },

  { name: 'right_clavicle', parent: 'neck', child: 'right_shoulder', radiusTop: 0.04, radiusBottom: 0.045, region: 'right_arm' },
  { name: 'right_upper_arm', parent: 'right_shoulder', child: 'right_elbow', radiusTop: 0.048, radiusBottom: 0.040, region: 'right_arm' },
  { name: 'right_forearm', parent: 'right_elbow', child: 'right_wrist', radiusTop: 0.038, radiusBottom: 0.030, region: 'right_arm' },

  { name: 'left_pelvis', parent: 'hips', child: 'left_hip', radiusTop: 0.055, radiusBottom: 0.06, region: 'left_leg' },
  { name: 'left_thigh', parent: 'left_hip', child: 'left_knee', radiusTop: 0.068, radiusBottom: 0.052, region: 'left_leg' },
  { name: 'left_shin', parent: 'left_knee', child: 'left_ankle', radiusTop: 0.050, radiusBottom: 0.036, region: 'left_leg' },
  { name: 'left_foot_seg', parent: 'left_ankle', child: 'left_foot', radiusTop: 0.035, radiusBottom: 0.025, region: 'left_leg' },

  { name: 'right_pelvis', parent: 'hips', child: 'right_hip', radiusTop: 0.055, radiusBottom: 0.06, region: 'right_leg' },
  { name: 'right_thigh', parent: 'right_hip', child: 'right_knee', radiusTop: 0.068, radiusBottom: 0.052, region: 'right_leg' },
  { name: 'right_shin', parent: 'right_knee', child: 'right_ankle', radiusTop: 0.050, radiusBottom: 0.036, region: 'right_leg' },
  { name: 'right_foot_seg', parent: 'right_ankle', child: 'right_foot', radiusTop: 0.035, radiusBottom: 0.025, region: 'right_leg' },
]

/** World-space position in meters, with +Y up and +Z toward the audience. */
export type Vec3Tuple = [number, number, number]
export type QuatTuple = [number, number, number, number]

export type DetailJointName = 'nose' | `${'left'|'right'}_${'ear'|'eye'|'heel'|'big_toe'|'small_toe'|`thumb_${'cmc'|'mcp'|'ip'|'tip'}`|`${'index'|'middle'|'ring'|'pinky'}_${'mcp'|'pip'|'dip'|'tip'}`}`
export type CameraFocus='all'|'chest'|'handsL'|'handsR'|'feet'

export interface MotionFrame {
  /** Explicit unavailable frame: keep timestamp and use an empty joint table. */
  valid?: boolean
  invalid_reason?: string | null
  frame_idx: number
  timestamp: number
  joints_3d: Partial<Record<CoreJointName | DetailJointName, Vec3Tuple | null>>
  bone_quaternions?: Record<string, QuatTuple>
}

export interface MotionData {
  schema_version?: string
  metadata?: Record<string, unknown>
  attribution?: string
  fps: number
  duration: number
  joint_names: string[]
  is_mirrored?: boolean
  mesh_glb_url?: string
  frames: MotionFrame[]
}

export type LayoutMode = 'side-by-side' | 'overlay'
export type RenderStyle = 'mannequin' | 'skeleton' | 'avatar-glb'
export type CameraPreset = 'front' | 'left' | 'right' | 'back' | 'top' | 'free'
export type JointErrors = Partial<Record<CoreJointName, number>>

export interface ActiveIssueFocus {
  issueId: number
  affectedJoints: CoreJointName[]
  title?: string
}

export interface DanceStage3DProps {
  refMotion: MotionData | null
  userMotion: MotionData | null
  /** User video time in seconds. */
  userTime: number
  /** Reference time in seconds, optionally aligned by the caller. */
  refTime?: number
  /** Current normalized error by joint, from 0 to 1. */
  jointErrors?: JointErrors
  activeIssue?: ActiveIssueFocus | null
  layoutMode: LayoutMode
  renderStyle?: RenderStyle
  normalizeBodyScale?: boolean
  showTrails?: boolean
  cameraPreset?: CameraPreset
  className?: string
  follow?: boolean
  mirror?: boolean
  focus?: CameraFocus
  /** Enable cyan on the reference in split view. White is the default. */
  tintReference?: boolean
  /** Optional Quaternius UAL or Universal Base model. Omit to use the standard UAL mannequin. */
  modelUrl?: string
  /** Use a host clock without a React update on each frame. */
  getTime?: () => {userTime:number;refTime?:number;jointErrors?:JointErrors}
  onReady?: () => void
  onError?: (error:Error) => void

}
