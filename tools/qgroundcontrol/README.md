# AgroMax QGroundControl for Windows

The Windows build uses the upstream QGroundControl **5.1.5** GUI and packaged components. AgroMax artwork, Windows icon and light/dark surfaces use a pinned upstream commit. The desktop patch adds the AgroMax workspace to the same ApplicationWindow and preserves the native QGroundControl screens. See [AgroMax Desktop](../../docs/AGROMAX_DESKTOP.md) for the current build and acceptance procedure.

## Build and install

1. Open **Releases** in the AgroMax GitHub repository and find **AgroMax QGroundControl 5.1.5 for Windows**.
2. Run `AgroMax-QGroundControl-Windows-x64.exe`. Keep the installer in a separate directory from the stock QGroundControl installation.
3. In AgroMax, open **Uçuş planı → Masaüstünde aç**. Confirm the browser's app-opening prompt. Download the plan from the parcel and import it through **Plan → File → Open** in the desktop application.

The installer registers the URI handler for a fixed executable and removes it on uninstall. It passes zero URI arguments. For a portable build, register the same handler under your Windows account:

   ```powershell
   .\Register-AgroMaxGroundControl.ps1 -Executable "C:\Program Files\AgroMax-QGroundControl\bin\AgroMax-QGroundControl.exe"
   ```

Remove the portable handler by removing only `HKCU:\Software\Classes\agromax-qgc`.

For local source development, apply both patches in the order shown in the desktop guide. The manual Windows workflow packages the installer and retains it as a build artifact. Upstream license notices remain in the [pinned QGroundControl source](https://github.com/mavlink/qgroundcontrol/tree/3a67d31f0c36bf3fe38ec52970d250a89d0aaf67).
