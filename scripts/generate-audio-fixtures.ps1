Add-Type -AssemblyName System.Speech

$outDir = Join-Path $PSScriptRoot "..\tests\fixtures\audio"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = $synth.GetInstalledVoices()
if (-not $voices -or $voices.Count -eq 0) {
  throw "No installed SAPI voices found on this system."
}

$englishVoice = $voices | Where-Object { $_.VoiceInfo.Culture.Name -like "en-*" } | Select-Object -First 1
if ($englishVoice) {
  $synth.SelectVoice($englishVoice.VoiceInfo.Name)
}
$synth.Rate = -1
$synth.Volume = 100

$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(
  16000,
  [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
  [System.Speech.AudioFormat.AudioChannel]::Mono
)

$fixtures = @(
  @{ file = "e4.wav"; text = "e 4" },
  @{ file = "d4.wav"; text = "d 4" },
  @{ file = "nf3.wav"; text = "knight f 3" },
  @{ file = "nc6.wav"; text = "knight c 6" },
  @{ file = "bb5.wav"; text = "bishop b 5" },
  @{ file = "bxc6.wav"; text = "bishop takes c 6" },
  @{ file = "exd5.wav"; text = "e takes d 5" },
  @{ file = "castle-kingside.wav"; text = "castle kingside" },
  @{ file = "castle-queenside.wav"; text = "castle queenside" },
  @{ file = "e8-queen.wav"; text = "e 8 queen" },
  @{ file = "rad1.wav"; text = "rook a d 1" }
)

foreach ($item in $fixtures) {
  $targetPath = Join-Path $outDir $item.file
  $synth.SetOutputToWaveFile($targetPath, $format)
  $synth.Speak($item.text)
  $synth.SetOutputToNull()
  $size = (Get-Item $targetPath).Length
  Write-Host ("Generated {0} ({1} bytes) for '{2}'" -f $item.file, $size, $item.text)
}

$synth.Dispose()
