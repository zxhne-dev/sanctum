# Buduje public/audio z nagran CC0. Uzycie: python3 scripts/build_sfx.py <klon CC0-Public-Domain-Sounds>
import sys, shutil, subprocess, numpy as np
SR = 44100
ROOT, OUT = sys.argv[1], 'public/audio'
W = ROOT + '/warfork-cc0/sounds/'
S = ROOT + '/Micro Pack - Organic Wooshes/'

def load(path, pitch=1.0, lp=0, hp=0):
    if not path.startswith(ROOT): path = W + path
    f = [f'aresample={SR}', f'asetrate={int(SR*pitch)}', f'aresample={SR}']
    if lp: f.append(f'lowpass=f={lp}')
    if hp: f.append(f'highpass=f={hp}')
    raw = subprocess.run(['ffmpeg','-v','error','-i',path,'-af',','.join(f),'-ac','1','-f','f32le','-'],capture_output=True,check=True).stdout
    a = np.frombuffer(raw, np.float32).copy()
    loud = np.flatnonzero(np.abs(a) > 0.02*np.abs(a).max())   # przytnij cisze
    return a[loud[0]:loud[-1]+1]

def mix(*layers):  # (sygnal, glosnosc, opoznienie_s)
    n = max(int(d*SR)+len(a) for a,g,d in layers)
    out = np.zeros(n, np.float32)
    for a,g,d in layers:
        i = int(d*SR); out[i:i+len(a)] += a/np.abs(a).max()*g
    return out

def save(name, a, dur=None, peak=0.89, fade=0.03):
    if dur: a = a[:int(dur*SR)]
    a = a.copy(); n = min(len(a), int(fade*SR))
    if n: a[-n:] *= np.linspace(1, 0, n)
    a *= peak/np.abs(a).max()
    subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar',str(SR),'-ac','1','-i','-','-c:a','libvorbis','-q:a','5',f'{OUT}/{name}.ogg'],input=a.astype(np.float32).tobytes(),check=True)

for i,p in enumerate((1.0, 1.08, 0.93), 1):
    save(f'laser_{i}', mix((load(f'weapons/plasmagun_strong{i}.ogg',p),1,0),(load('weapons/machinegun_fire.ogg',1.5,hp=1200),.35,0)), .28)
    save(f'laser_enemy_{i}', mix((load('weapons/instagun_strong.ogg',p*.82),.8,0),(load(f'weapons/plasmagun_strong{i}.ogg',p*.62),1,0)), .45, fade=.15)
    save(f'impact_{i}', mix((load(f'weapons/laser_hit{i-1}.ogg',p),1,0),(load('weapons/plasmagun_strong_explosion.ogg',p*1.2),.55,0)))
    save(f'hit_{i}', mix((load(f'weapons/blade_hitflsh{i}.ogg',1.15),.8,0),(load(f'weapons/laser_hit{i-1}.ogg',.8),.7,0)), .3, fade=.08)
    save(f'enemy_death_{i}', mix((load(f'weapons/bladegun_strong_hit_{i}.ogg',.85),1,0),(load('weapons/laser_strong_stop.ogg',p*.7),.8,.04),(load('weapons/electrobolt_hit.ogg',p*.6),.7,0)))
    save(f'sub_impact_{i}', mix((load('weapons/rocket_strong_explosion.ogg',p*.6,lp=260),1,0),
         (np.float32(np.sin(2*np.pi*np.cumsum(np.linspace(75*p,30,int(.8*SR)))/SR)*np.exp(-np.linspace(0,5,int(.8*SR)))),.8,0)), fade=.2)
for i,(src,p) in enumerate((('gren_strong_explosion1',1.0),('gren_strong_explosion2',.92),('rocket_strong_explosion',1.1)),1):
    save(f'explosion_debris_{i}', mix((load(f'weapons/{src}.ogg',p),1,0),(load('misc/gibs_explosion.wav',p*.75,hp=500),.3,.07)), fade=.2)
for i,p in enumerate((1.0,1.07,.94),1):
    save(f'ricochet_{i}', load(f'weapons/ric{1 if i != 2 else 2}.ogg',p))
for i,p in enumerate((1.0,.9),1):
    save(f'rocket_launch_{i}', mix((load('weapons/rocket_fire_strong.ogg',p),1,0),(load('weapons/grenlaunch_strong.ogg',p*.8),.6,0)))
    a = load('weapons/rocket_fly_strong.ogg', p); n = int(.25*SR); x = np.linspace(0,1,n)
    loop = a[:-n].copy(); loop[:n] = a[:n]*np.sqrt(x) + a[-n:]*np.sqrt(1-x)
    save(f'whistle_{i}', loop, fade=0)
    c = load('weapons/electrobolt_hum.ogg', 1.3*p)[:int(.6*SR)]
    c = mix((c,1,0),(load('weapons/laser_strong_quad_hum.ogg',1.5*p),.5,.05))[:int(.6*SR)]
    save(f'charge_{i}', c*np.linspace(.1,1,len(c))**1.5)
for i,(n,p) in enumerate(((1,1.0),(3,1.0),(1,1.1),(3,.9)),1):
    save(f'step_{i}', load(f'world/ft_step{n}.ogg',p,lp=6000), .25, fade=.08)
for i,n in enumerate((25,50,75),1):
    save(f'hurt_{i}', load(f'players/male/pain{n}.ogg'))
save('death_1', load('players/male/death.ogg'))
for i,n in enumerate((1,3),1):
    save(f'dash_{i}', mix((load(S+f'Swish {n}.wav'),1,0),(load('weapons/rocket_fire_strong.ogg',1.6,hp=300),.25,0)), .4, fade=.12)
    save(f'melee_windup_{i}', load(S+f'Swish {n}.wav',.7), .45, fade=.1)
for i in (1,2,3):
    save(f'melee_swing_{i}', mix((load(f'weapons/blade_strike{i}.ogg'),1,0),(load(S+'Slash.wav',.9),.6,0)))
click = load('weapons/weapon_switch.ogg')
save('reload_start_1', mix((click,1,0),(load('weapons/laser_strong_stop.ogg',1.4),.45,.05)), .5, fade=.1)
save('reload_end_1', mix((load('items/ammo_pickup.ogg'),1,0),(click,.8,.12)))
save('rocket_arm_1', mix((click,1,0),(load('items/weapon_pickup.ogg',.8),.7,.06)))
save('rocket_ready_1', load('items/item_spawn.ogg',1.2))
save('artillery_1', load('weapons/grenlaunch_strong.ogg',.75))
save('xp_1', load('items/armor_shard.ogg',1.3), .22, fade=.1)
save('level_up_1', load('items/quad_pickup.ogg'), 1.8, fade=.5)
save('unlock_1', load('items/regen_pickup.ogg'))
save('ui_hover_1', load('menu/mouseover.wav'))
save('ui_select_1', load('menu/ok.wav'))
dong = lambda p: load('world/dong.wav', p)
save('wave_1', mix((dong(.5),1,0),(dong(.5),.6,.28)), fade=.2)
save('victory_1', mix(*[(load('items/armor_yellow.ogg',p),.7,i*.16) for i,p in enumerate((1,1.26,1.5,2))],(load('items/megahealth.ogg'),1,.64)), fade=.3)
save('game_over_1', mix((dong(.6),1,0),(dong(.5),1,.35),(dong(.4),1,.75),(load('weapons/laser_strong_stop.ogg',.35),.5,.75)), fade=.3)
shutil.copy(ROOT+'/warfork-cc0/music/fvi-Chronos.ogg', OUT+'/soundtrack.ogg')
