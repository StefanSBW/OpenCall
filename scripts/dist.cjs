// Builds the Windows installer. On Linux and Mac, electron-builder normally starts Wine to produce the uninstaller.
// It can also read it straight out of the installer, but only does so on newer Macs, so choose that path here.
if (process.platform !== 'win32') require('app-builder-lib/out/util/macosVersion').isMacOsCatalina = () => true

const {build, Platform, Arch} = require('electron-builder')

build({targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never'}).then(
  files => console.log(files.join('\n')),
  err => {
    console.error(err)
    process.exitCode = 1
  }
)
