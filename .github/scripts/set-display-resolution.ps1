# Raises the display of a GitHub-hosted Windows runner to 1920x1080 and fails if the change did
# not take effect, so a runner image where it stops working shows up as a failed step instead of
# tests quietly running on the smaller screen.
#
# Hosted Windows runners start at 1024x768, so maximized VS Code is 1024x720 and moves the
# Terminal and Help menus into the title bar's "More" menu. 1920x1080 matches the Xvfb screen of
# the Linux runs (run-test-groups.sh) and is the largest the hosted runners support
# (actions/runner-images#2935).

$ErrorActionPreference = 'Stop'
$width = 1920
$height = 1080

Set-DisplayResolution -Width $width -Height $height -Force
Get-DisplayResolution | Out-String | Write-Host

Add-Type -AssemblyName System.Windows.Forms
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
Write-Host "Primary screen: $($bounds.Width)x$($bounds.Height)"
if ($bounds.Width -ne $width -or $bounds.Height -ne $height) {
	Write-Host "::error::Display resolution is $($bounds.Width)x$($bounds.Height), expected ${width}x${height}"
	exit 1
}
