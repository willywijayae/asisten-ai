// Konfigurasi pm2: pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: "wa-gateway",
      cwd: __dirname,
      script: "src/index.mjs",
      // Satu proses saja: dua gateway dengan sesi yang sama akan saling menendang.
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      restart_delay: 5000,
      max_memory_restart: "400M",
      kill_timeout: 8000,
      time: true,
    },
  ],
};
