# One-command upgrade script once GEMINI_API_KEY is upgraded from Free Tier (or server capacity returns).
# Runs Nano Banana 3 (native 4K/2K RGBA transparency) + Gemini Omni 1.2 Flash (1080p motion reel).
param(
  [string]$EnvFile = "C:\EaZYDev\vVault\.env.local"
)

$ErrorActionPreference = "Stop"
$SiteRoot = Split-Path -Parent $PSScriptRoot
$LayersDir = Join-Path $SiteRoot "assets\layers"
$MediaDir = Join-Path $SiteRoot "assets\media"
$WorkDir = Join-Path $SiteRoot ".work-nano"
$Pipeline = "C:\Users\eazy4\.gemini\config\skills\nano-banana-parallax\scripts\layer_pipeline.mjs"
$OmniScript = "C:\Users\eazy4\.gemini\config\plugins\gemini-api\skills\gemini-omni-flash-api\scripts\video\generate_video.py"

New-Item -ItemType Directory -Force -Path $LayersDir, $MediaDir, $WorkDir | Out-Null

# Scene 1: Obsidian Gallery Cover (3 planes)
node --env-file="$EnvFile" $Pipeline generate `
  --background opaque --size 4K --ratio 16:9 `
  --prompt "Full-frame edge-to-edge 16:9 medium-format architectural photograph of a serene obsidian-slate digital gallery chamber at twilight, deep charcoal concrete walls, subtle brushed anodized aluminum floor strips, soft cool-cyan and warm-amber ambient rim light along the far horizon wall. Keep the entire upper-center 60% of the frame calm, smooth, uncluttered deep-slate negative space ideal for giant bold typography. Zero text, zero logos, zero people." `
  --out "$WorkDir\s1_scene_raw.png"
node $Pipeline export-base --src "$WorkDir\s1_scene_raw.png" --out "$LayersDir\s1-scene-3840.webp"

node --env-file="$EnvFile" $Pipeline generate `
  --background transparent --size 4K --ratio 16:9 --ref "$WorkDir\s1_scene_raw.png" `
  --prompt "Matching the exact directional light and palette of the reference image: a close-up foreground dark brushed-metal display plinth anchored off the bottom-center edge, rising cleanly into the lower 30% height so a giant title sandwiched behind it stays readable. Crisp edges, RGBA PNG." `
  --out "$WorkDir\s1_mid_raw.png"
node $Pipeline clean-rgba --src "$WorkDir\s1_mid_raw.png" --bleed 12,16,22 --out "$LayersDir\s1-mid-3840.webp"

node --env-file="$EnvFile" $Pipeline generate `
  --background transparent --size 4K --ratio 16:9 --ref "$WorkDir\s1_scene_raw.png" `
  --prompt "Matching the exact lighting of the reference image: close-up dark anodized aluminum studio framing edges anchored strictly along the far left and far right outer borders, leaving the center 78% completely transparent. Shallow depth of field, RGBA PNG." `
  --out "$WorkDir\s1_near_raw.png"
node $Pipeline clean-rgba --src "$WorkDir\s1_near_raw.png" --bleed 12,16,22 --out "$LayersDir\s1-near-3840.webp"

# Scene 2: Color DNA Optical Prisms
node --env-file="$EnvFile" $Pipeline generate `
  --background opaque --size 4K --ratio 16:9 `
  --prompt "Full-frame edge-to-edge 16:9 macro studio photograph of smoked glass prisms and dark titanium blocks resting along the lower-right edge of a matte obsidian slate table, refracting amber, cyan, and cobalt light softly onto the surface. Left 55% and upper 50% completely calm deep-slate negative space. Zero text, zero logos." `
  --out "$WorkDir\s2_scene_raw.png"
node $Pipeline export-base --src "$WorkDir\s2_scene_raw.png" --out "$LayersDir\s2-scene-3840.webp"

# Scene 3: Closing Horizon Finale
node --env-file="$EnvFile" $Pipeline generate `
  --background opaque --size 4K --ratio 16:9 `
  --prompt "Full-frame edge-to-edge 16:9 medium-format architectural photograph from a dark brushed-slate rooftop terrace looking over a calm twilight horizon with faint warm amber and teal dawn glow. Upper 65% calm low-detail indigo-slate sky. Zero text, zero logos, zero people." `
  --out "$WorkDir\s3_scene_raw.png"
node $Pipeline export-base --src "$WorkDir\s3_scene_raw.png" --out "$LayersDir\s3-scene-3840.webp"

# Gemini Omni 1.2 Flash 1080p Hero Reel
$envLine = Get-Content $EnvFile | Where-Object { $_ -match '^GEMINI_API_KEY=' } | Select-Object -First 1
if ($envLine) {
  $env:GEMINI_API_KEY = ($envLine -replace '^GEMINI_API_KEY=', '').Trim()
  python $OmniScript "Single continuous smooth architectural camera push-in through the dark slate gallery chamber toward the glowing horizon wall. Subtle cool-cyan and warm-amber ambient light reflections glide across brushed aluminum. No dialogue, no text, no scene cuts." `
    --first-frame "$WorkDir\s1_scene_raw.png" `
    --resolution 1080p --duration 6 `
    --output "$MediaDir\vault-reel.mp4"
}
Write-Host "Done! Assets exported to $LayersDir and $MediaDir"
