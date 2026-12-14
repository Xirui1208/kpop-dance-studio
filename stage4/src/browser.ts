// Browser entry for the shared vanilla JS player. The GLB is inlined by Vite library mode.
import {createRoot} from 'react-dom/client'
import {jsx as element} from 'react/jsx-runtime'
import {DanceStage3D, parseMotion} from './index'
Object.assign(window, {KpopStageRuntime:{createRoot,element,DanceStage3D,parseMotion}})
