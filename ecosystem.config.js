module.exports = {
  apps: [
    {
      name: 'checker-namthang',
      cwd: '/var/www/checker-namthang',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3008',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3008,
      },
    },
  ],
};
