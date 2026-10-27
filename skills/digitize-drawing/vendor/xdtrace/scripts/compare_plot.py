"""Compare an actual native PDF using an explicitly reviewed registration."""
from pathlib import Path
import argparse,json
import numpy as np,cv2,pymupdf as fitz
from PIL import Image

def main():
    p=argparse.ArgumentParser();p.add_argument('--reference',type=Path,required=True);p.add_argument('--pdf',type=Path,required=True);p.add_argument('--registration',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--supersample',type=int,default=4);a=p.parse_args()
    if a.output.exists() and any(a.output.iterdir()):raise FileExistsError('Use a new comparison directory')
    a.output.mkdir(parents=True,exist_ok=True);reg=json.loads(a.registration.read_text(encoding='utf8'));pdf=fitz.open(a.pdf);page=pdf[0]
    if list(page.rect)!=reg['page_points']:raise ValueError('Paper geometry differs from reviewed registration')
    with Image.open(a.reference) as im:
        im=im.convert('RGBA');base=Image.new('RGBA',im.size,'white');base.alpha_composite(im);ref=np.asarray(base.convert('L'))
    h,w=ref.shape
    if [w,h]!=reg['source_size']:raise ValueError('Reference size differs from registration')
    pp=reg['points_per_source_pixel'];ox,oy=reg['crop_origin_points'];ss=a.supersample
    if pp<=0 or not 1<=ss<=8:raise ValueError('Invalid sampling scale')
    factor=ss/pp;mat=fitz.Matrix(factor,0,0,factor,-ox*factor,-oy*factor);fitz.TOOLS.set_aa_level(0);display=page.get_displaylist();render=np.full((h,w),255,np.uint8)
    for top in range(0,h,256):
        bottom=min(top+256,h);pix=display.get_pixmap(matrix=mat,clip=fitz.Rect(ox,oy+top*pp,ox+w*pp,oy+bottom*pp),colorspace=fitz.csGRAY,alpha=False)
        raw=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width);strip=np.full(((bottom-top)*ss,w*ss),255,np.uint8)
        px=pix.x;py=pix.y-top*ss;dx=max(px,0);dy=max(py,0);sx=max(-px,0);sy=max(-py,0);ch=min(strip.shape[0]-dy,pix.height-sy);cw=min(strip.shape[1]-dx,pix.width-sx)
        if ch>0 and cw>0:strip[dy:dy+ch,dx:dx+cw]=raw[sy:sy+ch,sx:sx+cw]
        render[top:bottom]=cv2.resize(strip,(w,bottom-top),interpolation=cv2.INTER_AREA)
    a1=ref<128;a2=render<128;inter=int((a1&a2).sum());union=int((a1|a2).sum());n1=int(a1.sum());n2=int(a2.sum())
    if not n1 or not n2:raise ValueError('Empty foreground; investigate export before reporting scores')
    d1=cv2.dilate(a1.astype('uint8'),np.ones((3,3),np.uint8))>0;d2=cv2.dilate(a2.astype('uint8'),np.ones((3,3),np.uint8))>0
    report={'pdf':str(a.pdf.resolve()),'registration':reg,'foreground_iou':inter/union,'foreground_precision':inter/n2,'foreground_recall':inter/n1,'within_1px_precision':float(d1[a2].mean()),'within_1px_recall':float(d2[a1].mean()),'gray_mae_all':float(cv2.absdiff(ref,render).mean()),'pdf_vector_paths':len(page.get_drawings()),'pdf_embedded_images':len(page.get_images()),'supersample':ss,'tolerance_metric':'Chebyshev 1px, not exact pixel identity'}
    def save_png(path,pixels):
        ok,encoded=cv2.imencode('.png',pixels)
        if not ok:raise RuntimeError('PNG encoding failed')
        path.write_bytes(encoded.tobytes())
    save_png(a.output/'render.png',render);scale=min(1,2400/w);size=(round(w*scale),round(h*scale));save_png(a.output/'preview.png',cv2.resize(render,size,interpolation=cv2.INTER_AREA))
    (a.output/'comparison.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report,indent=2))
if __name__=='__main__':main()
