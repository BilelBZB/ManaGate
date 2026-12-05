# Rasterise the foreground, background and glyph of each cell exported by the Ratatui terminal test.
param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$font=New-Object Drawing.Font('Consolas',14,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$format=[Drawing.StringFormat]::GenericTypographic
$brushes=@{}
function Get-CellBrush([string]$hex,[string]$fallback){
    if (-not $hex) { $hex=$fallback }
    if (-not $brushes.ContainsKey($hex)) {
        $brushes[$hex]=New-Object Drawing.SolidBrush([Drawing.ColorTranslator]::FromHtml($hex))
    }
    return $brushes[$hex]
}
try {
    foreach ($name in 'overview','benchmark','diagnostics'){
        $frame=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Directory ($name+'.json')) | ConvertFrom-Json
        if ($frame.width -lt 1 -or $frame.width -gt 500 -or $frame.height -lt 1 -or $frame.height -gt 250 -or $frame.cells.Count -ne $frame.width*$frame.height){throw 'Invalid terminal dimensions'}
        $bmp=New-Object Drawing.Bitmap(($frame.width*9),($frame.height*18))
        $g=[Drawing.Graphics]::FromImage($bmp)
        try {
            $g.TextRenderingHint=[Drawing.Text.TextRenderingHint]::ClearTypeGridFit
            for($i=0;$i -lt $frame.cells.Count;$i++){
                $cell=$frame.cells[$i]
                $x=9*($i%$frame.width)
                $y=18*[Math]::Floor($i/$frame.width)
                $fg=Get-CellBrush $cell[1] '#F5F1EB'
                $bg=Get-CellBrush $cell[2] '#13170C'
                $g.FillRectangle($bg,$x,$y,9,18)
                if($cell[0] -eq [string][char]0x2580){$g.FillRectangle($fg,$x,$y,9,9)}
                elseif($cell[0] -eq [string][char]0x2584){$g.FillRectangle($fg,$x,($y+9),9,9)}
                elseif($cell[0] -ne ' '){$g.DrawString([string]$cell[0],$font,$fg,[float]$x,[float]($y+1),$format)}
            }
            $bmp.Save((Join-Path $Directory ($name+'.png')),[Drawing.Imaging.ImageFormat]::Png)
        } finally {$g.Dispose();$bmp.Dispose()}
    }
} finally {foreach($brush in $brushes.Values){$brush.Dispose()};$font.Dispose()}
