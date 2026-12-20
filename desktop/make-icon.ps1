# Genere desktop\icon.ico (chandeliers ambre sur fond sombre) et frontend\public\icon-*.png
Add-Type -AssemblyName System.Drawing
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function New-IconBitmap([int]$s) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $r = [int]($s * 0.18)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $r * 2, $r * 2, 180, 90)
  $path.AddArc($s - $r * 2 - 1, 0, $r * 2, $r * 2, 270, 90)
  $path.AddArc($s - $r * 2 - 1, $s - $r * 2 - 1, $r * 2, $r * 2, 0, 90)
  $path.AddArc(0, $s - $r * 2 - 1, $r * 2, $r * 2, 90, 90)
  $path.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 11, 14, 20))), $path)
  $amber = [System.Drawing.Color]::FromArgb(255, 245, 166, 35)
  $green = [System.Drawing.Color]::FromArgb(255, 38, 194, 129)
  $red = [System.Drawing.Color]::FromArgb(255, 239, 83, 80)
  # (x centre, haut meche, haut corps, bas corps, bas meche, couleur) en fractions de la taille
  $candles = @(
    @(0.25, 0.48, 0.55, 0.75, 0.82, $red),
    @(0.50, 0.30, 0.38, 0.62, 0.72, $green),
    @(0.75, 0.14, 0.20, 0.48, 0.58, $amber)
  )
  $bw = [Math]::Max(2, $s * 0.15)
  foreach ($c in $candles) {
    $x = $s * $c[0]; $col = $c[5]
    $pen = New-Object System.Drawing.Pen $col, ([Math]::Max(1, $s * 0.035))
    $g.DrawLine($pen, [float]$x, [float]($s * $c[1]), [float]$x, [float]($s * $c[4]))
    $g.FillRectangle((New-Object System.Drawing.SolidBrush $col), [float]($x - $bw / 2), [float]($s * $c[2]), [float]$bw, [float]($s * ($c[3] - $c[2])))
  }
  $g.Dispose()
  return $bmp
}

# ICO multi-tailles (PNG embarques)
$sizes = 16, 24, 32, 48, 64, 128, 256
$pngs = foreach ($s in $sizes) {
  $ms = New-Object System.IO.MemoryStream
  (New-IconBitmap $s).Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  , $ms.ToArray()
}
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $out
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $b = if ($s -ge 256) { 0 } else { $s }
  $w.Write([byte]$b); $w.Write([byte]$b); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write($p) }
[System.IO.File]::WriteAllBytes((Join-Path $here "icon.ico"), $out.ToArray())

# PNG pour l'ecran d'accueil iPhone / PWA (fond plein, iOS arrondit lui-meme)
$public = Join-Path (Split-Path -Parent $here) "frontend\public"
New-Item -ItemType Directory -Force $public | Out-Null
foreach ($s in 180, 192, 512) {
  $full = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($full)
  $g.Clear([System.Drawing.Color]::FromArgb(255, 11, 14, 20))
  $g.DrawImage((New-IconBitmap $s), 0, 0, $s, $s)
  $g.Dispose()
  $full.Save((Join-Path $public "icon-$s.png"), [System.Drawing.Imaging.ImageFormat]::Png)
}
"ok"
