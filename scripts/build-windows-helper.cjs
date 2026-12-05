const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');

function compile(source, output, references = []) {
  const root = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET');
  const framework = ['Framework64', 'Framework']
    .map(name => join(root, name, 'v4.0.30319')).find(folder => existsSync(join(folder, 'csc.exe')));
  if (!framework) throw new Error('Windows .NET Framework 4.x compiler is required.');
  const refs = references.map(ref => '/reference:' + join(framework, ref));
  execFileSync(join(framework, 'csc.exe'), ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu',
    '/utf8output', '/codepage:65001', '/out:' + output, ...refs, source], {stdio: 'inherit'});
}
function build() {
  const root = resolve(__dirname, '..');
  const dir = join(root, '.native-win');
  mkdirSync(dir, {recursive: true});
  compile(join(root, 'native/windows/KakaoCapture.cs'), join(dir, 'PocketRelay.KakaoCapture.exe'),
    ['WPF/UIAutomationClient.dll', 'WPF/UIAutomationTypes.dll', 'WPF/WindowsBase.dll']);
}
if (require.main === module && process.platform === 'win32') build();
module.exports = {compile};
