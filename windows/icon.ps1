# Draw the launcher's two chevrons at Windows taskbar and Explorer sizes.
param([Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$sizes = 16,24,32,48,64,128,256
$images = @()
foreach ($size in $sizes) {
    $bitmap = [Drawing.Bitmap]::new($size,$size)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $stream = [IO.MemoryStream]::new()
    $teal = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(97,229,199))
    $gold = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(255,193,114))
    try {
        $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.Clear([Drawing.Color]::FromArgb(10,17,28))
        $graphics.ScaleTransform(($size/64.0),($size/64.0))
        $graphics.FillPolygon($teal,[Drawing.Point[]]@(
            [Drawing.Point]::new(7,44), [Drawing.Point]::new(32,5),
            [Drawing.Point]::new(57,44), [Drawing.Point]::new(32,31)))
        $graphics.FillPolygon($gold,[Drawing.Point[]]@(
            [Drawing.Point]::new(7,58), [Drawing.Point]::new(32,40),
            [Drawing.Point]::new(57,58), [Drawing.Point]::new(32,53)))
        $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
        $images += ,$stream.ToArray()
    } finally {
        $graphics.Dispose()
        $bitmap.Dispose()
        $stream.Dispose()
        $teal.Dispose()
        $gold.Dispose()
    }
}
$writer=[IO.BinaryWriter]::new([IO.File]::Create($Output))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i=0; $i -lt $sizes.Count; ++$i) {
        $width = [byte]($sizes[$i] % 256)
        $writer.Write([byte[]]@($width,$width,0,0))
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$images[$i].Length)
        $writer.Write([uint32]$offset)
        $offset += $images[$i].Length
    }
    foreach ($image in $images) { $writer.Write([byte[]]$image) }
} finally { $writer.Dispose() }
