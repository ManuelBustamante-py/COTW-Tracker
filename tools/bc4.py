import numpy as np,sys
from PIL import Image
def bc4(data,w,h):
    blocks=np.frombuffer(data,dtype=np.uint8)[:w*h//2].reshape(-1,8)
    a0=blocks[:,0].astype(np.int32);a1=blocks[:,1].astype(np.int32)
    bits=np.zeros(len(blocks),dtype=np.uint64)
    for i in range(6): bits|=blocks[:,2+i].astype(np.uint64)<<np.uint64(8*i)
    pal=np.zeros((len(blocks),8),np.int32);pal[:,0]=a0;pal[:,1]=a1
    m=a0>a1
    for i in range(1,7):
        pal[:,i+1]=np.where(m,((7-i)*a0+i*a1)//7,0)
    for i in range(1,5):
        pal[:,i+1]=np.where(m,pal[:,i+1],((5-i)*a0+i*a1)//5)
    pal[:,6]=np.where(m,pal[:,6],0);pal[:,7]=np.where(m,pal[:,7],255)
    idx=np.stack([((bits>>np.uint64(3*k))&np.uint64(7)).astype(np.int32) for k in range(16)],1)
    px=np.take_along_axis(pal,idx,1).reshape(h//4,w//4,4,4).transpose(0,2,1,3).reshape(h,w)
    return px.astype(np.uint8)
if __name__=='__main__':
    for fn in sys.argv[1:]:
        d=open(fn,'rb').read()
        img=bc4(d[128:],2048,2048);Image.fromarray(img).resize((512,512)).save(fn+'.png');print(fn,img.min(),img.max())
