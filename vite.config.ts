import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/].*(?:highlight\.js|lowlight|rehype-highlight)[@\\/]/.test(id)) return 'syntax'
          if (/[\\/]node_modules[\\/].*(?:katex|rehype-katex)[@\\/]/.test(id)) return 'math'
          if (/[\\/]node_modules[\\/].*(?:react-dom|scheduler)[@\\/]/.test(id)) return 'render'
        },
      },
    },
  },
})
