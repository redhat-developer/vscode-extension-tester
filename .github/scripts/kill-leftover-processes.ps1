# Kills every process whose executable lives in the ExTester storage folder ($env:TEST_RESOURCES),
# that is the VS Code and ChromeDriver a finished test group left behind, and waits for them to
# exit so that their files (the user data dir above all) are unlocked.
#
# The Windows half of kill_leftovers in run-test-groups.sh: Git Bash cannot see native processes
# by their executable path.

$sep = [IO.Path]::DirectorySeparatorChar
$root = [IO.Path]::GetFullPath($env:TEST_RESOURCES).TrimEnd($sep) + $sep
$procs = @(Get-CimInstance Win32_Process | Where-Object {
		$_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
	})
foreach ($p in $procs) {
	Write-Host "Killing leftover $($p.Name) ($($p.ProcessId))"
	Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}
if ($procs.Count) {
	Wait-Process -Id $procs.ProcessId -Timeout 15 -ErrorAction SilentlyContinue
}
