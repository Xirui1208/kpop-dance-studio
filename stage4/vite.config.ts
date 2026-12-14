import {defineConfig} from 'vite'
export default defineConfig({
  build:{
    lib:{entry:'src/browser.ts',name:'KpopStage',formats:['iife'],fileName:()=> 'stage4.js'},
    outDir:'../vendor',emptyOutDir:false, target:'es2020',
    rollupOptions:{output:{inlineDynamicImports:true,banner:'/* MOVA DanceStage3D 1.3.0 - GPL-3.0. Sources and notices in stage4/. */'}}
  },
  define:{'process.env.NODE_ENV':JSON.stringify('production')}
})
