#!/usr/bin/env bash
# Builds public/sfx/orbital-blast.ogg and orbital-theme.ogg from CC0 OpenGameArt sources (see ASSETS.md).
# Usage: scripts/audio/build-orbital-sfx.sh <download dir>
set -euo pipefail
src=${1:?download dir}
out=$(cd "$(dirname "$0")/../.." && pwd)/public/sfx
base=https://opengameart.org/sites/default/files
fetch() { [ -s "$src/$1" ] || curl -sL -o "$src/$1" "$base/$2"; }
fetch chunky.mp3 'Chunky%20Explosion.mp3'
fetch muffled.wav 'NenadSimic%20-%20Muffled%20Distant%20Explosion.wav'
fetch theme.wav 'Production_Intro_Theme.wav'

# The blast: the explosion slowed to 0.78x for size, its chest pushed and mud cut, over the log-drum sub thump,
# tanh-driven, squeezed and limited so it lands as one dense hit with a long rolling tail.
ffmpeg -v error -y -i "$src/chunky.mp3" -i "$src/muffled.wav" -filter_complex "
  [0:a]aresample=48000,asetrate=37440,aresample=48000,
    equalizer=f=90:t=q:w=1:g=6,equalizer=f=320:t=q:w=1.2:g=-4,equalizer=f=2600:t=q:w=1:g=3,volume=2.2[body];
  [1:a]aresample=48000,lowpass=f=160,volume=1.4[sub];
  [body][sub]amix=inputs=2:normalize=0,
    asoftclip=type=tanh:threshold=0.7,
    acompressor=threshold=0.12:ratio=6:attack=3:release=180:makeup=2.5,
    alimiter=limit=0.94:attack=1:release=60,
    afade=t=out:st=5.4:d=1.6,atrim=0:7" -ac 2 -c:a libvorbis -q:a 6 "$out/orbital-blast.ogg"

# The theme: the orchestral intro from its first note, brought up and evened out so it carries over the blast.
ffmpeg -v error -y -i "$src/theme.wav" -af "
  atrim=start=0.22,asetpts=PTS-STARTPTS,aresample=48000,
  equalizer=f=70:t=q:w=1:g=3,
  acompressor=threshold=0.08:ratio=3:attack=20:release=300:makeup=2,
  loudnorm=I=-13:TP=-1:LRA=9,
  alimiter=limit=0.94,
  afade=t=out:st=10.2:d=1.5" -ar 48000 -ac 2 -c:a libvorbis -q:a 6 "$out/orbital-theme.ogg"
