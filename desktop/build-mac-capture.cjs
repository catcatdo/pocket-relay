const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform === 'darwin') {
  const source = path.join(__dirname, 'native', 'capture.swift');
  const output = path.join(__dirname, 'native', 'relay-kakao-mac');
  const result = spawnSync('/usr/bin/xcrun', ['swiftc', '-O', '-target',
    'arm64-apple-macos13.0', source, '-o', output], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
  fs.chmodSync(output, 0o755);
}
