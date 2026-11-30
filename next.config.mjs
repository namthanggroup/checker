/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['mssql', 'tedious'],
  reactStrictMode: false,
};

export default nextConfig;
