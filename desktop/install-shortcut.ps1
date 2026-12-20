# Cree les raccourcis "Terminal Trading" sur le Bureau et dans le menu Demarrer.
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$electron = Join-Path $here "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $electron)) {
  Write-Host "Electron n'est pas installe. Lance d'abord : cd desktop ; npm install"
  exit 1
}
$shell = New-Object -ComObject WScript.Shell
$targets = @(
  [Environment]::GetFolderPath("Desktop"),
  (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs")
)
$variants = @(
  @{ Name = "Terminal Trading"; Args = "`"$here`"" },
  @{ Name = "Terminal Trading (accès iPhone)"; Args = "`"$here`" --lan" }
)
foreach ($dir in $targets) { foreach ($v in $variants) {
  $lnk = $shell.CreateShortcut((Join-Path $dir "$($v.Name).lnk"))
  $lnk.TargetPath = $electron
  $lnk.Arguments = $v.Args
  $lnk.WorkingDirectory = $here
  $lnk.IconLocation = (Join-Path $here "icon.ico") + ",0"
  $lnk.Description = "Terminal d'analyse des marches financiers"
  $lnk.Save()
  Write-Host "Raccourci cree : $dir\$($v.Name).lnk"
} }
