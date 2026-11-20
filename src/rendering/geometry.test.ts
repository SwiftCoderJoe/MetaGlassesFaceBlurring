import { describe, it, expect } from 'vitest';
import { paddedRect } from './geometry';
import { gaussianBlur } from './gaussian';

describe('face mask geometry', () => {
  it('pads each side without shrinking fractional face bounds', () => {
    expect(paddedRect({x:0.4,y:0.4,width:0.2,height:0.2}, 100, 100)).toEqual({x:33,y:33,width:34,height:34});
  });
  it('clamps faces at source edges', () => {
    expect(paddedRect({x:-0.1,y:0,width:0.3,height:0.4},100,100)).toEqual({x:0,y:0,width:31,height:54});
  });
  it.each([NaN, Infinity, -1, 0])('rejects invalid box width %s', width => {
    expect(()=>paddedRect({x:0,y:0,width,height:0.1},100,100)).toThrow();
  });
  it('rejects boxes outside the image',()=>expect(()=>paddedRect({x:2,y:0,width:1,height:1},100,100)).toThrow());
});

describe('Gaussian fallback', () => {
  it('removes checkerboard detail and preserves an opaque image', () => {
    const pixels = new Uint8ClampedArray(16*16*4);
    for(let y=0;y<16;y++) for(let x=0;x<16;x++) { const n=(y*16+x)*4; pixels[n]=pixels[n+1]=pixels[n+2]=(x+y)%2?255:0;pixels[n+3]=255; }
    const blurred = gaussianBlur(pixels,16,16,2);
    expect(blurred[(8*16+8)*4]).toBeGreaterThan(110);
    expect(blurred[(8*16+8)*4]).toBeLessThan(145);
    expect([...blurred.filter((_,i)=>i%4===3)].every(v=>v===255)).toBe(true);
    expect(pixels[(8*16+8)*4]).toBe(0);
  });
  it('preserves a constant color', () => {
    const pixels = new Uint8ClampedArray(8*8*4).fill(90);
    expect(gaussianBlur(pixels,8,8,2)).toEqual(pixels);
  });
});
