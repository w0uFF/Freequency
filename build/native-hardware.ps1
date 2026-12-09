$ErrorActionPreference = 'Stop'
try {
  $gpus = @(Get-CimInstance Win32_VideoController -OperationTimeoutSec 3 | ForEach-Object Name)
  $backends = [System.Collections.Generic.List[string]]::new()
  $nvidia = Get-Command nvidia-smi.exe -CommandType Application -ErrorAction SilentlyContinue
  if ($nvidia -and ($gpus -match 'NVIDIA')) {
    $gpuInfo = & $nvidia.Source --query-gpu=memory.total --format=csv,noheader,nounits 2>$null
    if ($LASTEXITCODE -eq 0 -and @($gpuInfo | Where-Object { $_ -match '^\s*[1-9]\d*\s*$' }).Count -gt 0) {
      $backends.Add('cuda')
    }
  }
  if ([Environment]::OSVersion.Version.Build -ge 22000) {
    $cpu = Get-CimInstance Win32_Processor -OperationTimeoutSec 2 | Select-Object -First 1 -ExpandProperty Name
    $supportedRadeon = '\b(?:RX\s+(?:9070(?:\s+XT)?|9060\s+XT|7900\s+XTX|7700)|AI\s+PRO\s+R9700|PRO\s+W7900)(?![a-z0-9]|\s+(?:XT|GRE|M))(?:\b|$)'
    $supportedRyzen = '\bRyzen(?:\(TM\))?\s+AI\s+(?:Max\+\s*395|Max\s*(?:390|385)|9\s+(?:HX\s*)?(?:475|470|465|375|370|365))\b'
    if (($gpus -match $supportedRadeon) -or (($gpus -match 'AMD|Radeon') -and $cpu -match $supportedRyzen)) { $backends.Add('rocm') }
    if ($gpus -match '\b(?:Intel(?:\(R\))?\s+)?Arc(?:\(TM\))?\s+(?:Graphics|[AB]\d{3}|1\d\d[VTP])\b') { $backends.Add('xpu') }
  }
  $backends.Add('cpu')
  Write-Output (($backends -join ',') + '|' + (($gpus | Select-Object -First 2) -join ' / '))
} catch {
  Write-Output 'cpu|Graphics details unavailable'
}
