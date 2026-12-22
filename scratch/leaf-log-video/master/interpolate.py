"""Interpolate camera motion between full-resolution browser capture frames.

Estimate a local displacement mesh from the terrain at reduced resolution and
resample both original images onto the intermediate camera position. The mesh
retains fine detail from the source photos while avoiding ordinary crossfades.
"""
import argparse
import io
import math
from pathlib import Path
import subprocess

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from PIL import Image


def fit(image, crop):
    return image.crop(crop).resize((2560, 1440), Image.Resampling.LANCZOS)


def flow(a, b, xs, ys):
    # Patch matching at 512x288, where a large source displacement spans only
    # a handful of pixels. A second pass around the coarse match refines it.
    h, w = a.shape
    pad = 24
    patch = 6
    search = 16
    aa = np.pad(a, pad, mode='edge')
    bb = np.pad(b, pad, mode='edge')
    result = np.zeros((len(ys), len(xs), 2), np.float32)
    for j, y in enumerate(ys):
        for i, x in enumerate(xs):
            cy, cx = int(y)+pad, int(x)+pad
            template = aa[cy-patch:cy+patch+1,cx-patch:cx+patch+1]
            area = bb[cy-patch-search:cy+patch+search+1,cx-patch-search:cx+patch+search+1]
            # Downsample the candidate lattice for the initial displacement.
            windows = sliding_window_view(area, template.shape)[::2,::2,::2,::2]
            delta = windows - template[::2,::2]
            scores = np.mean(delta*delta, axis=(-1,-2))
            dy, dx = np.unravel_index(np.argmin(scores), scores.shape)
            cy2, cx2 = cy + int(dy)*2-search, cx + int(dx)*2-search
            area = bb[cy2-patch-2:cy2+patch+3,cx2-patch-2:cx2+patch+3]
            windows = sliding_window_view(area, template.shape)
            delta = windows - template
            dy2, dx2 = np.unravel_index(np.argmin(np.mean(delta*delta,axis=(-1,-2))), (5,5))
            result[j,i] = (cx2+dx2-2-cx,cy2+dy2-2-cy)
    # Reject isolated matches caused by repeated roof/field textures.
    padded = np.pad(result, ((1,1),(1,1),(0,0)), mode='edge')
    neighborhood = sliding_window_view(padded,(3,3),axis=(0,1))
    median = np.median(neighborhood,axis=(-1,-2))
    error = np.linalg.norm(result-median,axis=-1)
    result = np.where((error>5)[...,None],median,result)
    return result*.72 + median*.28


def warped(image, movement, factor, xs, ys):
    width,height=image.size
    grid_x = np.round(np.array(xs)*width/512).astype(int)
    grid_y = np.round(np.array(ys)*height/288).astype(int)
    grid_x[-1]=width; grid_y[-1]=height
    shift = movement * (factor*5)
    mesh = []
    for y in range(len(grid_y)-1):
        for x in range(len(grid_x)-1):
            bounds=(grid_x[x],grid_y[y],grid_x[x+1],grid_y[y+1])
            corners=[]
            for j,i in ((y,x),(y+1,x),(y+1,x+1),(y,x+1)):
                corners.extend((grid_x[i]+shift[j,i,0],grid_y[j]+shift[j,i,1]))
            mesh.append((bounds,tuple(corners)))
    return image.transform(image.size,Image.Transform.MESH,mesh,Image.Resampling.BICUBIC)


def main():
    p=argparse.ArgumentParser()
    p.add_argument('folder',type=Path); p.add_argument('output',type=Path)
    p.add_argument('--first',type=int,default=0); p.add_argument('--last',type=int,required=True)
    p.add_argument('--count',type=int,required=True)
    p.add_argument('--crop',type=int,nargs=4,default=(192,0,2880,1512))
    p.add_argument('--logo',type=Path)
    p.add_argument('--zoom',type=float,nargs=2,default=(1.04,1.10))
    args=p.parse_args()
    xs=list(range(0,512,20))+[512]; ys=list(range(0,288,20))+[288]
    def load(index):
        return fit(Image.open(args.folder/f'{index:04}.jpg').convert('RGB'),args.crop)
    def gray(image):
        return np.array(image.resize((512,288),Image.Resampling.BILINEAR).convert('L'),dtype=np.float32)
    ffmpeg=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','60','-c:v','mjpeg','-i','pipe:0','-frames:v',str(args.count),'-an','-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq','15','-b:v','0','-profile:v','high','-pix_fmt','yuv420p','-r','60',str(args.output)],stdin=subprocess.PIPE)
    logo=Image.open(args.logo).convert('RGBA').resize((510,191),Image.Resampling.LANCZOS) if args.logo else None
    last_pair=-1
    try:
        for n in range(args.count):
            time=n/(args.count-1)
            position=args.first+time*(args.last-args.first)
            index=min(args.last-1,int(position)); t=position-index
            if index!=last_pair:
                first=load(index); second=load(index+1)
                a,b=gray(first),gray(second)
                f=flow(a,b,xs,ys); r=flow(b,a,xs,ys)
                last_pair=index
            if t<.0001: frame=first
            elif t>.9999: frame=second
            else:
                wa=warped(first,f,-t,xs,ys); wb=warped(second,r,-(1-t),xs,ys)
                frame=Image.blend(wa,wb,t)
            # A small continuous push-in hides remapping edges and adds a
            # smooth 60 Hz camera move beyond the original sampled camera.
            smooth=time*time*(3-2*time)
            z=args.zoom[0]+(args.zoom[1]-args.zoom[0])*smooth
            w,h=2560/z,1440/z
            x=(2560-w)*.51; y=(1440-h)*.42
            frame=frame.resize((2560,1440),Image.Resampling.LANCZOS,box=(x,y,x+w,y+h))
            if logo:
                frame.paste(logo,(53,46),logo)
            buf=io.BytesIO(); frame.save(buf,format='JPEG',quality=97,subsampling=0)
            ffmpeg.stdin.write(buf.getbuffer())
            if n%60==0: print(f'{args.output.name}: {n}/{args.count}',flush=True)
    finally:
        ffmpeg.stdin.close()
        code=ffmpeg.wait()
        if code: raise RuntimeError(f'ffmpeg exited {code}')

if __name__=='__main__': main()
