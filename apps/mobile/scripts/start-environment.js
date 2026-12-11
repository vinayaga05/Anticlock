#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const environment = process.argv[2];
if (!['production', 'development'].includes(environment)) {
  console.error('Usage: node scripts/start-environment.js production|development');
  process.exit(1);
}
const port = environment === 'development' ? '8082' : '8081';
const cwd = path.resolve(__dirname, '..');
const env = { ...process.env, RCT_METRO_PORT: port };
console.log(`Knock ${environment}: Metro ${port}; ${environment === 'production' ? 'https://api.anticlock.online' : 'local Docker API on port 4000'}`);
spawnSync(process.execPath, [path.join(__dirname, 'adb-reverse.js')], { cwd, env, stdio: 'inherit' });
const result = spawnSync(process.execPath, [require.resolve('react-native/cli.js'), 'start', '--port', port, ...process.argv.slice(3)], { cwd, env, stdio: 'inherit' });
process.exit(result.status ?? 1);
