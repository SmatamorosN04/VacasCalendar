const path = require('path');

module.exports = {
  apps: [
    {
      name: 'VacationCalendar',
      script: path.join(__dirname, 'backend', 'dist', 'server.js'),
      cwd: path.join(__dirname, 'backend'),
      env_file: path.join(__dirname, '.env'),
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        HOST: '0.0.0.0',
        PORT: 8007,
        DB_PATH: path.join(__dirname, 'data', 'database.sqlite')
      }
    }
  ]
};