import subprocess as s
from pathlib import Path
ff=next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
for lang,voice,lines in [('en','Samantha',['The train will arrive at the station','Please remember to bring your ticket','The doors will close in five minutes']),('ru','Milena',['Сегодня хорошая погода','Мы идём гулять в парк','Дети играют на улице'])]:
 for i,line in enumerate(lines):
  p=Path(f'target/{lang}{i}.aiff')
  s.run(['say','-v',voice,'-r','145','-o',str(p),line],check=True)
  assert p.stat().st_size>20000,p
 cmd=[str(ff),'-loglevel','error','-y','-f','lavfi','-i','color=c=navy:s=320x180:d=15']
 for i in range(3):cmd+=['-i',f'target/{lang}{i}.aiff']
 s.run(cmd+['-filter_complex','[1:a]adelay=1000[a];[2:a]adelay=6000[b];[3:a]adelay=11000[c];[a][b][c]amix=inputs=3:normalize=0,apad=whole_dur=15[o]','-map','0:v','-map','[o]','-c:v','libx264','-c:a','aac','-ar','48000',f'target/{lang}.mp4'],check=True)
 print(lang)
Path('target/ru.srt').write_text("""1
00:00:02,000 --> 00:00:03,700
Сегодня хорошая погода

2
00:00:11,000 --> 00:00:11,500
Дети играют дома
""", encoding='utf-8')
def encode(*args):
    s.run([str(ff), '-loglevel', 'error', '-y', *args], check=True)

encode('-i', 'target/ru.mp4', '-an', '-c:v', 'copy', 'target/mute.mp4')
encode('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '5', '-c:a', 'aac', 'target/silence.mp4')
encode('-stream_loop', '7', '-i', 'target/ru.mp4', '-c', 'copy', 'target/long.mp4')
