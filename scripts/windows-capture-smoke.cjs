// Run on the CI desktop using synthetic, isolated foreground windows and the shipped helper.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {compile} = require('./build-windows-helper.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-capture-fixture-'));
try {
  const fixture = path.join(dir, 'KakaoTalk.exe');
  compile(path.join(__dirname, 'windows-capture-fixture.cs'), fixture, ['System.Windows.Forms.dll', 'System.Drawing.dll']);
  const foreign = path.join(dir, 'OtherApplication.exe');
  fs.copyFileSync(fixture, foreign);
  for (const [app, mode] of [[fixture, 'room'], [fixture, 'list'], [foreign, 'foreign']]) {
    execFileSync(app, [process.execPath, path.join(__dirname, 'windows-capture-client.cjs'), process.argv[2], mode],
      {timeout: 55000, stdio: 'inherit'});
    console.log('Packaged foreground helper verified using synthetic Windows UI: ' + mode);
  }
} finally {
  fs.rmSync(dir, {recursive: true, force: true, maxRetries: 6, retryDelay: 200});
}
