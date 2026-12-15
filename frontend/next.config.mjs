import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  turbopack: {
    root: __dirname
  },
  output: 'export',
  // Nota: async rewrites() no funcionan con output: 'export'
  // Para producción, configura BACKEND_URL como variable de entorno
  // y usa fetch directo desde el frontend
};

export default nextConfig;
