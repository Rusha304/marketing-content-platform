#!/usr/bin/env bash
# Fills .gallery-photos/ with the four sample photos the design gallery
# (/dev/gallery) draws, made from the wallpapers that ship with macOS. Local
# files only: nothing is downloaded, and the folder is git-ignored, because
# the wallpapers are Apple's and are not ours to commit.
#
# Most of the photographic wallpapers are only installed as small previews,
# so a full-size one may be cut into several crops (a wide frame, a square,
# a portrait) to give the designs different shapes to fill.
set -euo pipefail

if ! command -v sips >/dev/null; then
  echo "gallery-photos: needs macOS (sips)." >&2
  exit 1
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/.gallery-photos"
pictures="/System/Library/Desktop Pictures"
count=4
min_width=1600

# Photographic wallpapers, best first. Abstract ones (iMac colours, Sonoma's
# hills) are left out: designs must be judged against real photos.
candidates=(
  "$pictures/.wallpapers/Sonoma Horizon/Sonoma Horizon.heic"
  "$pictures/Big Sur Coastline.heic"
  "$pictures/Big Sur Shore Rocks.heic"
  "$pictures/Catalina Coast.heic"
  "$pictures/The Cliffs.heic"
  "$pictures/The Lake.heic"
  "$pictures/Tree.heic"
)

width_of() { sips -g pixelWidth "$1" 2>/dev/null | awk '/pixelWidth/ { print $2 }'; }
height_of() { sips -g pixelHeight "$1" 2>/dev/null | awk '/pixelHeight/ { print $2 }'; }

sources=()
for file in "${candidates[@]}"; do
  [[ -f "$file" ]] || continue
  width="$(width_of "$file")"
  [[ -n "$width" && "$width" -ge "$min_width" ]] && sources+=("$file")
done

if [[ ${#sources[@]} -eq 0 ]]; then
  echo "gallery-photos: no photographic wallpaper of at least ${min_width}px found in $pictures." >&2
  exit 1
fi

mkdir -p "$out"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Crop shapes, cycled through when there are fewer sources than photos:
# the whole frame, a square from the left, a portrait from the right, a
# square from the middle.
crop() {
  local file="$1" shape="$2" target="$3"
  local width height side
  width="$(width_of "$file")"
  height="$(height_of "$file")"
  side=$(( width < height ? width : height ))
  sips -s format jpeg "$file" --out "$work/full.jpg" >/dev/null
  case "$shape" in
    0) cp "$work/full.jpg" "$target" ;;
    # sips treats an offset of "0 0" as no offset and crops the centre, so the left edge is "1 1".
    1) sips -c "$side" "$side" --cropOffset 1 1 "$work/full.jpg" --out "$target" >/dev/null ;;
    2)
      local portrait=$(( side * 4 / 5 ))
      sips -c "$side" "$portrait" --cropOffset 0 $(( width - portrait )) "$work/full.jpg" --out "$target" >/dev/null
      ;;
    3) sips -c "$side" "$side" --cropOffset 0 $(( (width - side) / 2 )) "$work/full.jpg" --out "$target" >/dev/null ;;
  esac
}

for (( n = 1; n <= count; n++ )); do
  index=$(( (n - 1) % ${#sources[@]} ))
  shape=$(( (n - 1) / ${#sources[@]} % 4 ))
  # With one source, each photo is a different crop of it.
  [[ ${#sources[@]} -eq 1 ]] && shape=$(( n - 1 ))
  file="${sources[$index]}"
  crop "$file" "$shape" "$work/$n.jpg"
  sips -s format jpeg -s formatOptions 82 --resampleWidth "$min_width" "$work/$n.jpg" --out "$out/$n.jpg" >/dev/null
  echo "gallery-photos: $n.jpg from $(basename "$file") (crop $shape)"
done
