/** @type {import('next').NextConfig} */
const nextConfig = {
  webpack: (config) => {
    // Required by pdfjs-dist / react-pdf in Next.js builds
    config.resolve.alias.canvas = false;
    config.resolve.alias.encoding = false;
    return config;
  },
};

export default nextConfig;
