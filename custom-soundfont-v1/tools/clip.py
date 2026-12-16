"""Make a tiny MP3 for listening: python tools/clip.py in.wav [in2.wav …] --out .work/x.mp3 [--start 0] [--dur 8]
Several inputs are joined with 0.4 s of silence (handy for OURS-then-REF in one clip). Mono 48 kbps, ≤ 20 s."""
import argparse, subprocess
p = argparse.ArgumentParser()
p.add_argument('inputs', nargs='+'); p.add_argument('--out', required=True)
p.add_argument('--start', type=float, default=0); p.add_argument('--dur', type=float, default=8)
a = p.parse_args()
dur = min(a.dur, 20 / len(a.inputs))
cmd = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y']
for f in a.inputs:
    cmd += ['-ss', str(a.start), '-t', str(dur), '-i', f]
parts = ''.join(f'[{i}:a]aresample=44100,aformat=channel_layouts=mono,apad=pad_dur=0.4[a{i}];' for i in range(len(a.inputs)))
parts += ''.join(f'[a{i}]' for i in range(len(a.inputs))) + f'concat=n={len(a.inputs)}:v=0:a=1[o]'
subprocess.run(cmd + ['-filter_complex', parts, '-map', '[o]', '-b:a', '48k', a.out], check=True)
