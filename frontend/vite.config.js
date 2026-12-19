import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import mockApi from './dev-mock/mockApi.js'

const useMock = process.env.MOCK_API === '1'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), ...(useMock ? [mockApi()] : [])],
  server: {
    port: 3000,
    ...(useMock ? {} : {
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:5000',
          changeOrigin: true,
          timeout: 75000,
          proxyTimeout: 75000,
        },
        '/images': {
          target: 'http://127.0.0.1:5000',
          changeOrigin: true,
        }
      }
    })
  }
})
