import {Vector3,PerspectiveCamera} from 'three'

// Orthogonal to the actual shoulder line in the horizontal plane. Inputs are
// already in world space (including the mirror), so correct only the parity.
export function shoulderYaw(left:Vector3,right:Vector3,mirrored=false){
  const dx=left.x-right.x,dz=left.z-right.z
  const sign=mirrored?-1:1
  if(dx*dx+dz*dz<1e-8)return 0
  return Math.atan2(-dz*sign,dx*sign)
}
export function placeCamera(camera:PerspectiveCamera,center:Vector3,yaw:number,aspect:number,extent:number,pitch=0,field=16){
  camera.fov=field
  camera.aspect=aspect
  const d=.5*extent/Math.tan(field*Math.PI/360)
  camera.position.set(Math.sin(yaw)*Math.cos(pitch)*d,Math.sin(pitch)*d,Math.cos(yaw)*Math.cos(pitch)*d).add(center)
  camera.lookAt(center)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}
