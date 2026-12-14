// Original robot badges. The sheet and key order matches the persisted role settings.
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const dir = 'src/renderer/assets';
mkdirSync(dir, { recursive: true });
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), bytes, u32(crc32(bytes))]);
}
const palette = [
  0x00867c, 0xee9234, 0x497fdb, 0xea6e74, 0x7758c9, 0x6da432,
  0xd35491, 0x159dc2, 0xba6641, 0x5265a7, 0xce9a10, 0x28885a
];
const ink = 0x16283d, milk = 0xfffcf3;
function paint(x, y, i, t, zoom, pose) {
  const hue = palette[i], dark = t === 3;
  const shell = t === 2 ? milk : hue;
  const edge = dark ? milk : ink;
  const bg = dark ? 0x213452 : [0xe6f4f3,0xffefd9,0xeeeaff][(i+t)%3];
  x /= zoom;
  y = (y-51)/zoom;
  const a = Math.abs(x), ear = 29 + i%3, tilt = pose*3;
  const r = [21,12,8,17,24][t];
  const box = (u,v,w,h,k) =>
    Math.max(0, Math.abs(u)-w+k)**2 + Math.max(0, Math.abs(v)-h+k)**2 <= k*k;
  const eye = Math.abs(x-tilt)-12;
  if (box(eye,y+1,4,5+i%3,4)) return dark ? 0xffe98a : milk;
  if (a < 6 && Math.abs(y-10+x*x/11) < 1.6) return milk;
  if (box(x-tilt,y,24,16,r/2)) return ink;
  if (box(x,y,31,24,r)) return shell;
  if (box(x,y,34,27,r)) return edge;
  if (box(a-33,y,7,8+i%4,5)) return t===2 ? hue : edge;
  const pin = i%2 ? a-15 : x;
  if (pin*pin+(y+38)**2 < 27) return shell;
  if (Math.abs(pin)<2 && y>-38 && y<0) return edge;
  if (y>27 && box(x+tilt,y-56,ear+pose*4,24,18))
    return a<6 && y<44 ? milk : shell;
  return bg;
}

const n = 192;
for (const [name,t,zoom=1,pose=0] of [
  ['portraits',0], ['riders',1], ['helmets',1,1.31],
  ['crew',2], ['crew-extra',2], ['hero',3], ['hero-close',3,1.31],
  ['high',4], ['high-close',4,1.31], ['athletic',1,0.93,1],
  ['athletic-turn',1,0.93,-1], ['athletic-front',1,0.93], ['athletic-close',1,1.2]
]) {
  const cols = t===2 ? 3 : 4, extra = name==='crew-extra';
  const w = n*cols, h = n*(extra ? 1 : 3);
  const raw = Buffer.alloc((3*w+1)*h);
  let p = 0;
  for (let y=0; y<h; y++) {
    p++;
    for (let x=0; x<w; x++) {
      const i = Math.floor(y/n)*cols + Math.floor(x/n) + (extra ? 9 : 0);
      const c = paint(((x%n+0.5)/n-0.5)*100, (y%n+0.5)/n*100, i,t,zoom,pose);
      raw.writeUIntBE(c,p,3);
      p+=3;
    }
  }
  writeFileSync(dir+'/'+name+'.png', Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(raw)), chunk('IEND',Buffer.alloc(0))
  ]));
}
