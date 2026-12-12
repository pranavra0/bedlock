#!/usr/bin/env python3
"""
Builds Bedlock's anime combat sounds in public/sfx/ from 効果音ラボ (Sound Effect Lab, soundeffect-lab.info).
Sound Effect Lab allows free use in games with no credit required. Bedlock is a personal project, and ASSETS.md lists
the sources anyway.

Each cue layers a few source recordings, each trimmed, retimed, filtered and offset. The mix is then driven hard
(tanh soft clip, a fast compressor and a limiter) so it lands as one dense, over-the-top hit. The result is
peak-normalized and summed to mono. Level, pan and space are set at runtime in apps/client/audio.ts.

Usage: scripts/audio/build-anime-sfx.py <download dir> [cue ...]
"""
import os
import subprocess
import sys
import urllib.request

import numpy as np

SITE = 'https://soundeffect-lab.info/sound'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'sfx')
RATE = 48000

# Where each source lives on the site.
SOURCES = {
    'battle': '''katana-gesture1 katana-gesture2 sword-gesture1 katana-slash1 katana-slash2 katana-slash5 sword-slash1
        iainuki1 katana-hold1 sword-drawn1 sword-clash2 sword-clash3 katana-clash1 katana-clash4 shield1 punch-middle2
        punch-high1 punch-high2 kick-high1 kick-middle1 super-arts-hit1 punch-stop1 down1 highspeed-movement1
        punch-swing1 step-into1 best-step-into1 kick-real-swing1 kick-real-swing2 punch-real-swing3
        rubbing-clothes-punch1 real-down1 blow4 magic-charge1 magic-wind1 grap1 transform-monster1 dragon-cry2
        rock-break1 landing1 mantle1 clasped bomb1 bomb2 bomb3 bomb4 handgun-ready1 handgun-firing1 shotgun-firing1
        shotgun-pumpaction2 sniperrifle--firing1 sniperrifle-boltaction1 machinegun-firing1 machinegun-magazine-remove1
        machinegun-magazine-set1 machinegun-slide1 bullets-bounce1 largerifle-firing1 cannon1 cannon2 missile1
        shot-struck1 power-up1 wepon-swing1 magic-electron1 magic-electron3 magic-gravity2''',
    'anime': '''eye-shine2 kira2 shakin1 shakin3 dizzy1 costume-drama2 costume-drama3 duck-laugh1 boyon1 boyoyon1
        hyun1 air-horn1 machdash1 gogogogo1 ban1 conch1 text-impact1 hero1
        hyoushigi2 drum-japanese1 koto-glissando1''',
    'animal': 'chicken-cry3',
    'various': 'metal-bat1 glass-break2 stone-break1',
    'environment': 'wind4',
}
CATEGORY = {name: category for category, names in SOURCES.items() for name in names.split()}


def L(name, start=0.0, length=None, at=0.0, gain=0.0, rate=1.0, fx=''):
    """One layer: a source trimmed from `start` for `length` s, placed at `at` s, `gain` dB, played at `rate`."""
    return dict(name=name, start=start, length=length, at=at, gain=gain, rate=rate, fx=fx)


# Master chains. `punch` drives hits into the clipper; `clean` keeps whooshes and glints airy.
PUNCH = 'asoftclip=type=tanh:threshold=0.6,acompressor=threshold=0.1:ratio=5:attack=1:release=90:makeup=2'
HARD = 'asoftclip=type=tanh:threshold=0.45,acompressor=threshold=0.08:ratio=8:attack=0.5:release=70:makeup=2.5'
CLEAN = 'acompressor=threshold=0.2:ratio=3:attack=4:release=120:makeup=1.4'
# Low-end weight under a hit: the body only, below the crack.
SUB = 'lowpass=f=180,lowpass=f=180'
CHEST = 'equalizer=f=110:t=q:w=1:g=5,equalizer=f=380:t=q:w=1.4:g=-4'
BITE = 'equalizer=f=3200:t=q:w=1:g=3'
# Turns a sustained source into a hit: full for a beat, then an exponential fall.
def DECAY(hold, fall):
    return f'afade=t=out:st={hold}:d={fall}:curve=exp'

CUES = {
    # Melee swings: a thin blade cut over a soft body of moving air.
    'swing-light': ([L('katana-gesture2', 0.02, 0.34), L('punch-swing1', 0, 0.12, gain=-5)], CLEAN, 0.4),
    'swing-heavy': ([L('sword-gesture1', 0.04, 0.3), L('kick-real-swing2', 0, 0.45, gain=-3)], CLEAN, 0.5),
    # A light connecting: the jidaigeki cut, the anime body blow under it and a crisp slap on top.
    'hit-light': ([L('katana-slash2', 0.02, 0.5), L('punch-high1', 0, 0.42, gain=-1, fx=CHEST),
                   L('punch-middle2', 0, 0.3, gain=-6)], PUNCH, 0.55),
    # A heavy connecting: the super-move hit, a long cut and a deep kick, saturated hard.
    'hit-heavy': ([L('super-arts-hit1', 0, 1.15, fx=CHEST + ',' + DECAY(0.12, 0.9)), L('katana-slash1', 0, 0.74, gain=-2),
                   L('kick-high1', 0, 0.7, gain=-3, rate=0.85, fx=SUB)], HARD, 1.2),
    # The parry: a ringing KA-KIIN over a ground-shaking clash, the blocked blow and the attacker's blade thrown back.
    'parry': ([L('sword-clash2', 0, 0.58), L('sword-clash3', 0, 1.35, gain=-3), L('punch-stop1', 0, 0.37, gain=-2, fx=CHEST),
               L('katana-clash4', 0, 0.5, at=0.05, gain=-7), L('super-arts-hit1', 0, 1.0, gain=-4, rate=0.8, fx=SUB + ',' + DECAY(0.1, 0.8))], PUNCH, 1.4),
    # The parried attacker, reeling: chicks circling its head for the stun.
    'stun': ([L('dizzy1', 0, 1.45, gain=6), L('dizzy1', 0, 1.45, at=1.3, gain=4)], CLEAN, 2.75),
    # The parry raised: a katana settling into guard.
    'guard': ([L('katana-hold1', 0.13, 0.4)], CLEAN, 0.4),
    # A shot batted back: blade on metal and a ricochet whine away.
    'deflect': ([L('katana-clash1', 0, 0.45), L('bullets-bounce1', 0.5, 0.7, at=0.04, gain=-4)], PUNCH, 0.75),
    'lunge': ([L('katana-gesture1', 0.04, 0.55), L('step-into1', 0, 0.6, gain=6)], CLEAN, 0.6),
    'dash': ([L('highspeed-movement1', 0, 0.75)], CLEAN, 0.75),
    'whiff': ([L('punch-real-swing3', 0.0, 0.39), L('kick-real-swing1', 0, 0.36, rate=0.85, gain=-4)], CLEAN, 0.45),
    # The heavy's preparation: power drawn in, timed to the strike (cue to contact is 0.38 s).
    'charge': ([L('magic-charge1', 0.07, 0.45, rate=1.15), L('clasped', 0.4, 0.4, gain=-6)], CLEAN, 0.42),
    # The point of no return: a blade glint.
    'commit': ([L('eye-shine2', 0, 0.6)], CLEAN, 0.6),
    'feint': ([L('rubbing-clothes-punch1', 0, 0.29), L('punch-swing1', 0, 0.12, gain=-4)], CLEAN, 0.3),
    # A whiffed parry: the kabuki vibraslap, KAAH, everyone knows you're open.
    'open': ([L('costume-drama3', 0, 0.36, gain=1)], CLEAN, 0.4),
    'tech': ([L('kira2', 0.03, 0.6)], CLEAN, 0.6),
    'hang': ([L('mantle1', 0, 0.5)], CLEAN, 0.5),
    'spike': ([L('kick-high1', 0, 0.74), L('best-step-into1', 0, 0.5, gain=-6)], PUNCH, 0.75),
    'knockdown': ([L('down1', 0, 0.69), L('bomb2', 0, 0.6, gain=-10, fx=SUB)], PUNCH, 0.7),
    # Confirmations, heard by the shooter only. Short and dry so they read through a firefight.
    'confirm-hit': ([L('shot-struck1', 0, 0.2, rate=1.1), L('punch-middle2', 0, 0.12, gain=-10)], PUNCH, 0.2),
    'confirm-critical': ([L('punch-middle2', 0, 0.28), L('katana-clash1', 0, 0.22, gain=-8, rate=1.2),
                          L('shot-struck1', 0, 0.2, gain=-4)], PUNCH, 0.3),
    'confirm-kill': ([L('text-impact1', 0, 0.9, fx=CHEST), L('iainuki1', 0.02, 0.9, gain=-5)], HARD, 1.0),
    'confirm-critical-kill': ([L('text-impact1', 0, 0.9, fx=CHEST), L('iainuki1', 0.02, 0.9, gain=-3),
                               L('sword-drawn1', 0, 0.8, at=0.05, gain=-8)], HARD, 1.0),
    # Guns: an anime report with a chest thump under it and a mechanical tail.
    'gun-pistol': ([L('handgun-firing1', 0.01, 0.42, fx=BITE), L('kick-middle1', 0, 0.3, gain=-8, fx=SUB),
                    L('handgun-ready1', 0, 0.2, at=0.07, gain=-16)], PUNCH, 0.42),
    'gun-smg': ([L('machinegun-firing1', 0, 0.15, fx=BITE), L('kick-middle1', 0, 0.16, gain=-12, rate=1.2, fx=SUB)], PUNCH, 0.16),
    'gun-shotgun': ([L('shotgun-firing1', 0, 0.9), L('cannon2', 0, 0.5, gain=-10), L('punch-high2', 0, 0.5, gain=-4, fx=SUB)],
                    HARD, 0.9),
    'gun-sniper': ([L('sniperrifle--firing1', 0, 1.1, fx=BITE), L('largerifle-firing1', 0, 1.3, gain=-5),
                    L('punch-high2', 0, 0.5, gain=-6, fx=SUB), L('sniperrifle-boltaction1', 0.0, 0.66, at=0.42, gain=-12)],
                   PUNCH, 1.25),
    'gun-launcher': ([L('cannon1', 0, 0.9), L('missile1', 0, 1.1, gain=-4), L('punch-high2', 0, 0.5, gain=-4, rate=0.8, fx=SUB)],
                     HARD, 1.1),
    'reload-start': ([L('machinegun-magazine-remove1', 0, 0.28)], CLEAN, 0.3),
    'reload-end': ([L('machinegun-magazine-set1', 0, 0.36), L('machinegun-slide1', 0, 0.32, at=0.22, gain=-2)], CLEAN, 0.6),
    # Explosions: the classic anime CHUDOON.
    'blast': ([L('bomb1', 0, 2.6), L('bomb3', 0, 1.8, gain=-4, fx=SUB)], HARD, 2.6),
    'blast-small': ([L('bomb2', 0, 1.6), L('punch-high2', 0, 0.5, gain=-6, fx=SUB)], PUNCH, 1.6),
    'death': ([L('bomb2', 0, 1.4, gain=-3), L('down1', 0, 0.69), L('super-arts-hit1', 0, 1.0, gain=-6, rate=0.75, fx=DECAY(0.1, 0.9))], HARD, 1.4),
    'land': ([L('landing1', 0, 0.29)], PUNCH, 0.3),
    # A rocket meeting an airborne pilot head on: a home run.
    'airshot': ([L('metal-bat1', 0, 1.1), L('super-arts-hit1', 0, 0.6, gain=-6, fx=SUB + ',' + DECAY(0.08, 0.5))], PUNCH, 1.1),
    # Abilities.
    # A winding field, stage clappers at lock, then a taiko-backed iaijutsu crack.
    'railgun-charge': ([L('magic-charge1', 0.02, 0.8, rate=0.72, gain=1),
                        L('magic-electron1', 0, 0.84, at=0.31, gain=-8, fx='highpass=f=450'),
                        L('power-up1', 0, 0.73, at=0.43, gain=-4, rate=0.94),
                        L('hyoushigi2', 0, 0.39, at=0.84, gain=-4)], CLEAN, 1.25),
    'railgun-fire': ([L('iainuki1', 0, 0.85, gain=1, fx=BITE),
                      L('largerifle-firing1', 0, 1.12, gain=-2, fx=CHEST),
                      L('drum-japanese1', 0, 1.18, gain=-3, fx='lowpass=f=720'),
                      L('magic-electron3', 0, 0.89, at=0.04, gain=-8)], HARD, 1.22),
    'railgun-impact': ([L('super-arts-hit1', 0, 0.78, gain=1, fx=CHEST + ',' + DECAY(0.10, 0.6)),
                        L('sword-clash3', 0, 0.6, gain=-3, rate=1.18, fx=BITE),
                        L('drum-japanese1', 0, 0.58, gain=-2, rate=0.82, fx=SUB)], HARD, 0.74),
    'magnet': ([L('magic-gravity2', 0, 0.76, gain=-3),
                L('koto-glissando1', 0, 0.95, at=0.04, gain=-4)], CLEAN, 0.98),
    'twister': ([L('magic-wind1', 0, 0.85), L('wind4', 1.0, 1.6, gain=-3)], CLEAN, 1.6),
    'wheel': ([L('machdash1', 0, 1.2)], CLEAN, 1.2),
    'wheel-ram': ([L('blow4', 0, 0.5), L('super-arts-hit1', 0, 0.8, gain=-4, fx=DECAY(0.1, 0.7))], HARD, 0.8),
    'goose': ([L('duck-laugh1', 0, 1.13, gain=2)], CLEAN, 1.15),
    # The goose's last word, over the detonation's own blast.
    'goose-squawk': ([L('chicken-cry3', 0, 0.36, gain=2)], CLEAN, 0.36),
    'boombox': ([L('air-horn1', 0, 1.33)], CLEAN, 1.35),
    'meteor': ([L('hyun1', 0.1, 2.0)], CLEAN, 2.0),
    'meteor-blast': ([L('bomb4', 0, 3.0), L('bomb1', 0, 2.0, gain=-5)], HARD, 3.0),
    'boing': ([L('boyon1', 0, 0.59)], CLEAN, 0.6),
    'boing-big': ([L('boyoyon1', 0, 1.2)], CLEAN, 1.2),
    # Breakables, pickups and round events.
    'crack': ([L('stone-break1', 0, 0.61)], PUNCH, 0.61),
    'crumble': ([L('rock-break1', 0, 2.8)], PUNCH, 2.8),
    'prism-arrival': ([L('shakin3', 0, 1.86)], CLEAN, 1.86),
    'prism-break': ([L('glass-break2', 0, 1.07), L('shakin1', 0, 1.26, at=0.08, gain=-4)], CLEAN, 1.3),
    'supply': ([L('conch1', 0.05, 2.3)], CLEAN, 2.3),
    'bounty': ([L('ban1', 0, 2.2), L('costume-drama2', 0, 0.45, gain=-4)], CLEAN, 2.2),
    'pickup-patch': ([L('power-up1', 0.02, 0.73)], CLEAN, 0.72),
    'pickup-weapon': ([L('handgun-ready1', 0, 0.2), L('shotgun-pumpaction2', 0, 0.41, at=0.05, gain=-4)], CLEAN, 0.45),
    'pickup-ability': ([L('shakin1', 0, 1.26)], CLEAN, 1.26),
    'pickup-armor': ([L('shield1', 0, 0.41)], CLEAN, 0.41),
}


def fetch(folder, name):
    path = os.path.join(folder, name + '.mp3')
    if os.path.exists(path) and os.path.getsize(path) > 5000:
        return path
    category = CATEGORY[name]
    request = urllib.request.Request(f'{SITE}/{category}/mp3/{name}.mp3',
                                     headers={'User-Agent': 'Mozilla/5.0', 'Referer': f'{SITE}/{category}/'})
    with urllib.request.urlopen(request) as response, open(path, 'wb') as file:
        file.write(response.read())
    return path


def render(folder, cue, layers, master, length):
    inputs, chains, labels = [], [], []
    for i, layer in enumerate(layers):
        inputs += ['-i', fetch(folder, layer['name'])]
        trim = f"atrim=start={layer['start']}" + (f":duration={layer['length']}" if layer['length'] else '')
        steps = [f'aresample={RATE}', 'aformat=channel_layouts=mono', trim, 'asetpts=PTS-STARTPTS']
        if layer['rate'] != 1:
            steps += [f"asetrate={round(RATE * layer['rate'])}", f'aresample={RATE}']
        steps += ['afade=t=out:st={:.3f}:d=0.03'.format(max(0, (layer['length'] or 9) / layer['rate'] - 0.03))]
        if layer['fx']:
            steps.append(layer['fx'])
        steps.append(f"volume={layer['gain']}dB")
        delay = round(layer['at'] * 1000)
        if delay:
            steps.append(f'adelay={delay}')
        chains.append(f'[{i}:a]' + ','.join(steps) + f'[l{i}]')
        labels.append(f'[l{i}]')
    graph = ';'.join(chains) + ';' + ''.join(labels) + f'amix=inputs={len(layers)}:normalize=0:duration=longest,' \
        + f'highpass=f=32,{master},atrim=0:{length},afade=t=out:st={max(0, length - 0.06):.3f}:d=0.06[out]'
    raw = subprocess.run(['ffmpeg', '-v', 'error', *inputs, '-filter_complex', graph, '-map', '[out]',
                          '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    samples = np.frombuffer(raw, dtype=np.float32)
    # Peak-normalize to -1 dBFS. Runtime gain sets each cue's level.
    samples = samples / max(1e-6, float(np.abs(samples).max())) * 10 ** (-1 / 20)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-',
                    '-c:a', 'libvorbis', '-q:a', '6', os.path.join(OUT, cue + '.ogg')],
                   input=samples.astype(np.float32).tobytes(), check=True)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    wanted = sys.argv[2:] or list(CUES)
    for cue in wanted:
        layers, master, length = CUES[cue]
        render(folder, cue, layers, master, length)
        print('built', cue)


if __name__ == '__main__':
    main()
